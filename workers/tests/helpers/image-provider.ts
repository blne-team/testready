import { env } from 'cloudflare:workers'
import { http } from 'msw'
import { tutorImage } from './tutor'

/** OpenAI image generation endpoint used when the test deployment configures images with the OpenAI provider. */
const imagesEndpoint = 'https://api.openai.com/v1/images/generations'
export const generatedImage = tutorImage

class ImageProvider {
  prompts: string[] = []

  reset() {
    this.prompts = []
  }

  handlers() {
    return [
      http.post(imagesEndpoint, async ({ request }) => {
        if (request.headers.get('Authorization') !== `Bearer ${env.OPENAI_IMAGE_KEY}`) return Response.json({ error: { message: 'Invalid key' } }, { status: 401 })
        const { prompt } = await request.json() as { prompt: string }
        this.prompts.push(prompt)
        return Response.json({ created: 0, data: [{ b64_json: generatedImage.slice(generatedImage.indexOf(',') + 1) }] })
      }),
    ]
  }
}

export const imageProvider = new ImageProvider()
