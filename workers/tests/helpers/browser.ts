type Screenshot = { url: string; selector: string; cookies: { name: string; value: string; url: string; httpOnly: boolean; secure: boolean; sameSite: string }[] }

/** What a view of a lesson looks like when the double takes it. */
const pictureBytes = new TextEncoder().encode('picture')

/** Stands in for Browser Run, which the `BROWSER` binding of the test Worker reaches: keeps what it was asked for, and draws nothing. */
class BrowserDouble {
  taken: Screenshot[] = []
  private statuses: number[] = []

  /** Answers the next request with `status` instead of a picture. */
  answerNext(status: number) {
    this.statuses.push(status)
  }

  take(options: Screenshot) {
    this.taken.push(options)
    const status = this.statuses.shift() ?? 200
    return status === 200 ? new Response(pictureBytes, { headers: { 'Content-Type': 'image/jpeg' } }) : new Response(null, { status })
  }
}

export const browserDouble = new BrowserDouble()
