## Browser preferences

{appName} keeps your display language, theme and accent colour in this browser’s local storage, so they apply before you sign in. While you sign in, the browser keeps the page to return to in session storage and removes it when sign-in finishes. Clearing this site’s browser data resets your preferences.

## Signed-in practice

Cloudflare Access handles sign-in. {appName} stores a TestReady account ID linked to the identity returned by Cloudflare Access, along with saved attempts, submitted answers, scores, and progress. This lets you resume on another browser. Use **Download my practice data** under **Settings → Privacy & data** to download your saved attempts.

In Learning, {appName} saves your lecture progress, your latest answer to each lecture quiz with its grade and any AI feedback, your notes on lecture canvases, the boards you create and the materials you add. Materials are stored as the text your browser extracts from them, not as the original files. Images you upload to a board, or to your notes on a lecture, are stored with them in private storage that only you can open; when an image is no longer on the canvas, scheduled cleanup deletes it.

Site managers can see your account email when the sign-in provider supplies it, account status, and learner group membership. They use this information to manage access to learning resources. Changes to access and resource publication are recorded in the site's audit history.

Generating questions sends your source text, any imported document name, and question settings to this site’s configured AI provider. Asking for an AI explanation sends your question and relevant practice context or study passages your account can access. In Learning, this can include your study goal, selected canvas items, and relevant earlier messages. Search keeps temporary follow-up context for 30 minutes, tied to your current sign-in. Learning saves your study chats to your account until you delete them. TestReady checks source access when you reopen a session. Short-answer grading sends your response, the question, and its reference material to the configured AI provider. The resulting grade and feedback are saved with your attempt. A generated set is stored if someone saves it as a draft.

Practice Tutor saves your conversations with your account for 30 days from the start of each conversation, so you can return to them after signing in again. For every tutor conversation in Practice, Search and Learning, TestReady records execution details such as the model, source versions, tool outcomes, and timing for the retention period the site owner sets (30 days unless the owner changes it, at most 365; Settings shows the current period).

**Saving tutor conversations is on by default.** While **Save my tutor conversations** is on, TestReady also saves the conversation itself for the same retention period: your question, the context and study passages sent to the AI provider, the tutor’s tool activity, and its reply. The team uses these records to review and improve the tutor. You can turn the setting off at any time under **Settings → Privacy & data**. Turning it off deletes conversation content already saved and stops saving new content; execution details remain until they expire. If you choose **Report this answer**, the TestReady site owner can review the selected exchange, your practice answer, and its execution details for AI quality improvement. Expired data is removed from the live database by scheduled cleanup. Cloudflare recovery backups may retain deleted records for their backup window.

When you attach an image to a tutor message, TestReady sends the image to the configured AI provider with that message. TestReady saves the conversation text according to the rules above. The uploaded image itself is only available in the current browser page.

Voice is optional. When this site offers voice questions and you record one in Learning, TestReady sends the short clip to the speech-recognition provider this site has configured. TestReady does not store the raw recording. You can review the transcription before sending it to the tutor, where it follows the same rules as a typed question. When you choose **Read aloud**, TestReady sends the reply text to the configured speech provider and plays the returned audio; the audio is not stored.

If you are allowed to use tutor images, the tutor may ask the site’s configured image provider to create an illustration from a description it writes. In Practice and Search, a generated image appears with that reply and is not saved. On a Learning board or lecture, the tutor’s image is stored with that canvas like an image you upload; if you discard the drawing it belongs to, scheduled cleanup deletes it.

The site uses HTTP-only cookies to complete sign-in, keep your account session active and, when you connect an agent, tie your decision to this browser. It sets no other cookies. Signing out ends your current TestReady session. Your saved attempts stay with your account.

## Connected agents

You can connect an AI agent, such as Claude or Codex, to your account through this site’s MCP server. You choose its access when you connect it: **Read** lets it read the learnings, collections, materials and question banks your account can read; **Read and draft** also lets it create learnings and write drafts of their syllabus and lectures. An agent cannot publish or delete anything, and cannot open your practice records, boards, chat conversations or account settings. {appName} stores a record of each connection with your account: the name the agent gave itself, where its access is sent, the access you chose and when you connected it. The agent’s sign-in tokens are stored only as hashes. Changes an agent makes to staff content are recorded in the audit history with the agent’s name. What you share with an agent is then handled by that agent’s provider under its own terms, not by this site.

A connection ends after 30 days. To end it sooner, choose **Disconnect** under **Settings → Connected agents**; suspending or deleting your account also ends every connection.

## Account and data requests

Use **Download my practice data** and **Download my Learning data** under **Settings → Privacy & data** to download your data at any time.

Contact the TestReady operator through your invitation for account or deletion requests. The operator will verify that you control the account. The site owner then deletes the account, which removes your sign-in link, sessions and connected agents, practice history, your own learnings, boards and their images, materials, study chats, quiz answers, progress, and tutor records and conversations from the live database. The audit history keeps a record that the account was deleted. Cloudflare provides the hosting and sign-in infrastructure.
