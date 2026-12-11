import type {
  AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { isoBase64URL, isoCBOR, isoUint8Array } from '@simplewebauthn/server/helpers'
import { env } from 'cloudflare:workers'

const flags = { userPresent: 0x01, userVerified: 0x04, backupEligible: 0x08, backedUp: 0x10, attestedData: 0x40 }
const encoder = new TextEncoder()
const sha256 = async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
const counterBytes = (counter: number) => new Uint8Array([counter >>> 24, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff])

/** An ECDSA signature in the DER form WebAuthn uses, from WebCrypto's raw `r || s`. */
function derSignature(raw: Uint8Array) {
  const integer = (bytes: Uint8Array) => {
    let start = 0
    while (start < bytes.length - 1 && bytes[start] === 0) start++
    const value = bytes.slice(start)
    const padded = value[0]! & 0x80 ? isoUint8Array.concat([new Uint8Array([0]), value]) : value
    return isoUint8Array.concat([new Uint8Array([0x02, padded.length]), padded])
  }
  const body = isoUint8Array.concat([integer(raw.slice(0, 32)), integer(raw.slice(32))])
  return isoUint8Array.concat([new Uint8Array([0x30, body.length]), body])
}

/** How a ceremony departs from an honest browser on the site, to test that the Worker refuses it. */
export interface CeremonyFault {
  origin?: string
  rpId?: string
  challenge?: string
  /** Leaves user presence out of the authenticator data. */
  absent?: boolean
  /** Leaves user verification (a PIN, fingerprint or face) out of the authenticator data. */
  unverified?: boolean
}

/**
 * A passkey held by a software authenticator, as a phone or a password manager would hold it: an ES256 key pair for one
 * relying party and one account, with a signature counter. `synced` passkeys report counter 0, as synced passkeys do.
 */
export class TestPasskey {
  private counter = 0

  private constructor(readonly credentialId: Uint8Array<ArrayBuffer>, private readonly keys: CryptoKeyPair, readonly userHandle: string,
    readonly rpId: string, private readonly synced: boolean) {}

  get id() {
    return isoBase64URL.fromBuffer(this.credentialId)
  }

  /** Creates a passkey for the registration `options` ask for, and the response a browser sends for it. */
  static async register(options: PublicKeyCredentialCreationOptionsJSON, { synced = false, ...fault }: CeremonyFault & { synced?: boolean } = {}) {
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
    const passkey = new TestPasskey(crypto.getRandomValues(new Uint8Array(16)), keys, options.user.id, options.rp.id!, synced)
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey) as ArrayBuffer)
    const publicKey = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, raw.slice(1, 33)], [-3, raw.slice(33)]]))
    const attested = isoUint8Array.concat([new Uint8Array(16), new Uint8Array([0, passkey.credentialId.length]), passkey.credentialId, publicKey])
    const authenticatorData = await passkey.authenticatorData(flags.attestedData, fault)
    const attestationObject = isoCBOR.encode(new Map<string, string | Uint8Array | Map<string, string>>([
      ['fmt', 'none'], ['attStmt', new Map<string, string>()], ['authData', isoUint8Array.concat([authenticatorData, attested])],
    ]))
    const credential: RegistrationResponseJSON = {
      id: passkey.id, rawId: passkey.id, type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {},
      response: {
        clientDataJSON: passkey.clientData('webauthn.create', options.challenge, fault),
        attestationObject: isoBase64URL.fromBuffer(attestationObject),
        transports: ['internal', 'hybrid'],
      },
    }
    return { passkey, credential }
  }

  /** Signs the sign-in challenge of `options`, as a browser reports it. */
  async assert(options: PublicKeyCredentialRequestOptionsJSON, fault: CeremonyFault = {}): Promise<AuthenticationResponseJSON> {
    if (!this.synced) this.counter++
    const authenticatorData = await this.authenticatorData(0, fault)
    const clientDataJSON = this.clientData('webauthn.get', options.challenge, fault)
    const signed = isoUint8Array.concat([authenticatorData, await sha256(isoBase64URL.toBuffer(clientDataJSON))])
    const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.keys.privateKey, signed))
    return {
      id: this.id, rawId: this.id, type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {},
      response: {
        clientDataJSON, authenticatorData: isoBase64URL.fromBuffer(authenticatorData),
        signature: isoBase64URL.fromBuffer(derSignature(signature)), userHandle: this.userHandle,
      },
    }
  }

  private clientData(type: string, challenge: string, fault: CeremonyFault) {
    const data = { type, challenge: fault.challenge ?? challenge, origin: fault.origin ?? env.APP_ORIGIN, crossOrigin: false }
    return isoBase64URL.fromBuffer(new Uint8Array(encoder.encode(JSON.stringify(data))))
  }

  private async authenticatorData(extra: number, fault: CeremonyFault) {
    const backup = this.synced ? flags.backupEligible | flags.backedUp : 0
    const present = fault.absent ? 0 : flags.userPresent
    const verified = fault.unverified ? 0 : flags.userVerified
    return isoUint8Array.concat([
      await sha256(encoder.encode(fault.rpId ?? this.rpId)), new Uint8Array([present | verified | backup | extra]), counterBytes(this.counter),
    ])
  }
}
