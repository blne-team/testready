## Browser preferences

{appName} keeps only your display language, theme and accent colour in this browser’s local storage, so they apply before you sign in. Clearing this site’s browser data resets your preferences.

## Sign-in

You sign in with a passkey, which {appName} manages itself. Site staff create your account and give you a one-time invitation link, where you create your first passkey. A passkey’s private key stays on your device or in your password manager, and any fingerprint, face or screen-lock check happens there: {appName} never receives your private key or biometric data. For each passkey, {appName} stores its public key, the name you give it, and when it was created and last used. You can add, rename and remove passkeys under **{settings} → {signInMethods}**.

If you lose your passkeys, staff can give you a one-time recovery link to create a new one, and may remove your existing passkeys first. Invitation and recovery links work once and expire; issuing a new link replaces the previous one.

If this site offers sign-in with an external provider, such as Google or Microsoft, and you link an account there to {appName}, {appName} stores the provider, the provider’s identifier for you, the email address it reports (shown so you can tell linked accounts apart), and when the link was made and last used. The provider handles that sign-in under its own terms. You can link and unlink accounts under **{settings} → {signInMethods}**; unlinking, staff removing your sign-in methods for recovery, or deleting your account removes the link.

If this site lets people create an account with a sign-in provider and you sign in with a provider account that isn’t linked to any {appName} account, {appName} creates an account for you. It stores the name and email address the provider reports as your account’s name and email, and links the provider account as described above. Site managers can see that name and email. A new account has no access until site staff grant it.

## Signed-in practice

{appName} stores your account’s saved attempts, submitted answers, scores, and progress. This lets you resume on another browser. Use **{downloadMyData}** under **{settings} → {privacyData}** to download your saved attempts with the rest of your records.

In **{learning}**, {appName} saves which lectures you have completed, the notes and drawings you add to each lecture's board, the learnings you create for yourself, the boards you create with the tutor notes and drawings you keep on them, and the materials you add. {appName} checks each answer you give to a question inside a lesson and saves it with your progress, wrong answers included, so the lesson remembers the questions you have answered and your mistakes can be reviewed later. A written answer to a lesson question is sent to this site’s configured AI provider to judge, as short answers in practice are. When you take a lecture's checkpoint, your answers are saved as a practice attempt, like the rest of your practice. A material you add keeps its original file, stored in private storage that only you can open, with the text your browser reads from it; when you remove the material, scheduled cleanup deletes its file. When this site offers transcription and you add an audio or video file, your browser sends its sound in short segments to the speech-recognition provider this site has configured, and the transcript is saved as the material's text. Images you upload to a board, or to your notes on a lecture, are stored with them in private storage that only you can open; when an image is no longer on the board, scheduled cleanup deletes it.

Site managers can see the name and the optional email entered when you were invited, your account status, and your learner group membership. They use this information to manage access to learning resources. The site owner can also see how much file and text storage your account uses and the quotas that apply to it. Invitations, recovery links, changes to access and resource publication are recorded in the site's audit history.

When you ask the assistant, your question goes to the AI provider your organization has set up, with what it needs to answer: the words you selected, what the page you are on shows, such as the lecture and step or the practice question and your answer, the earlier messages of the conversation, and what it looks up with your own access, such as passages of study materials or your progress and mistakes. Short-answer grading sends your response, the question, and its reference material to the same provider. The resulting grade and feedback are saved with your attempt.

Your conversations with the assistant, with your questions, the words you asked about, the place you asked from and its replies, are kept with your account until you delete them or your account is deleted. Staff cannot open them. For each reply, {appName} also records execution details such as the model, tool outcomes and timing for the retention period your organization sets ({retentionDefault} unless it is changed, at most {retentionMax}).

**Saving conversations for review is on by default.** While **{saveConversations}** is on, {appName} also keeps the content of each reply with those details, for the same period: your question, what was sent to the AI provider, what the assistant looked up, and its reply. Your organization uses these records to review and improve the assistant. You can turn the setting off at any time in the assistant, under **{pastConversations}**. Turning it off deletes that content already saved and stops saving it; execution details remain until they expire, and your conversations remain until you delete them. Expired data is removed from the live database by scheduled cleanup. Cloudflare recovery backups may retain deleted records for their backup window.

If you send **{lectureFeedback}** on a lecture, {appName} keeps what you wrote, what kind of feedback it is and where you were in the lecture (its version, the page and the step). The {appName} site owner reads it to improve the lectures, without your name. It is included when you download your data and is deleted with your account.

The site uses HTTP-only cookies to complete a sign-in step, keep your account session active and, when you connect an agent, tie your decision to this browser. It sets no other cookies. Signing out ends your current {appName} session. Your saved attempts stay with your account.

## Connected agents

You can connect an AI agent, such as Claude or Codex, to your account through this site’s MCP server. You decide what it may do when you connect it, and can change that at any time: everything your own roles allow, publishing and managing people included, or only the roles you give it at the places you choose. It never reaches more than your account does. An agent cannot answer questions for you, and cannot open your practice records, boards, chat conversations or account settings. {appName} stores a record of each connection with your account: the name the agent gave itself, where its access is sent, the access you chose and when you connected it. The agent’s sign-in tokens are stored only as hashes. Changes an agent makes to staff content are recorded in the audit history with the agent’s name. What you share with an agent is then handled by that agent’s provider under its own terms, not by this site.

A connection ends after {agentConnection}. To end it sooner, choose **{disconnect}** under **{settings} → {connectedAgents}**; suspending or deleting your account also ends every connection.

## Account and data requests

Use **{downloadMyData}** under **{settings} → {privacyData}** to download your data at any time: your practice attempts and answers, your answers to lesson questions, your own learnings, boards, materials (with the name, type and size of each original file) and progress, and your conversations with the assistant, with your questions and its replies.

Contact the {appName} operator through your invitation for account or deletion requests. The operator will verify that you control the account. The site owner then deletes the account, which removes your passkeys and linked accounts, sessions and connected agents, practice history, your own learnings, boards and their images, materials and their original files, lecture notes, progress, and the assistant’s records and your conversations with it from the live database. The audit history keeps a record that the account was deleted. Cloudflare provides the hosting infrastructure.
