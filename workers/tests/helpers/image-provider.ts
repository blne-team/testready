import { http } from 'msw'
import { tutorImage } from './tutor'

/** The pi-image backend's base URL, and the key it accepts, which the test site's image capability stores. */
export const imageProviderEndpoint = 'https://pi-image.example/v1'
export const imageProviderKey = 'test-image-key'
const imagesEndpoint = `${imageProviderEndpoint}/image`
export const generatedImage = tutorImage

class ImageProvider {
  prompts: string[] = []
  /** Whether the provider answers; when not, it fails every request. */
  available = true

  reset() {
    this.prompts = []
    this.available = true
  }

  handlers() {
    return [
      http.post(imagesEndpoint, async ({ request }) => {
        if (request.headers.get('Authorization') !== `Bearer ${imageProviderKey}`) return Response.json({ error: { message: 'Invalid key' } }, { status: 401 })
        const body = await request.json() as { context: { input: { text: string }[] } }
        this.prompts.push(body.context.input[0]!.text)
        if (!this.available) return Response.json({ error: { message: 'Unavailable' } }, { status: 503 })
        return Response.json({ output: [{ type: 'image', mimeType: 'image/png', data: generatedImage.split(',')[1] }] })
      }),
    ]
  }
}

export const imageProvider = new ImageProvider()
