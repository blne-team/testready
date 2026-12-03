## Browser preferences

{appName} stores preferences such as display language in your browser. Clearing this site’s browser data resets those preferences.

## Signed-in practice

Cloudflare Access handles sign-in. {appName} stores a TestReady account ID linked to the identity returned by Cloudflare Access, along with saved attempts, submitted answers, scores, and progress. This lets you resume on another browser. Use **Export practice data** in **My practice** to download your saved attempts.

Site managers can see your account email when the sign-in provider supplies it, account status, and learner group membership. They use this information to manage access to learning resources. Changes to access and resource publication are recorded in the site's audit history.

Generating questions sends your source text, any imported document name, and question settings to this site’s configured AI provider. Asking for an AI explanation sends your question and relevant practice context or study passages your account can access. Search and guided Learning keep temporary follow-up context for 30 minutes, tied to the current sign-in session. Personal Learning keeps conversations with their canvas and checks source access when you reopen them. Short-answer grading sends your response, the question, and its reference material to the configured AI provider. The resulting grade and feedback are saved with your attempt. A generated set is stored if someone saves it as a draft.

Practice Tutor saves your conversations with your account for 30 days from the start of each conversation, so you can return to them after signing in again. TestReady also records execution details such as the model, source versions, tool outcomes, and timing for up to 30 days. If you choose **Report this answer**, the TestReady site owner can review the selected exchange, your practice answer, and its execution details for AI quality improvement. Expired data is removed from the live database by scheduled cleanup. Cloudflare recovery backups may retain deleted records for their backup window.

The site uses an HTTP-only cookie to complete sign-in and keep your account session active. Signing out ends your current TestReady session. Your saved attempts stay with your account.

## Account and data requests

Contact the TestReady operator through your invitation for account or deletion requests. The operator will verify that you control the account before removing its hosted practice data. Cloudflare provides the hosting and sign-in infrastructure.
