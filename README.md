# Haimechar Public Accountability Portal

Bilingual, static civic-information website for Haimchar Upazila, Chandpur, Bangladesh.

## Local preview
Open `index.html` in a browser, or run `python3 -m http.server 8080` from the repository root and visit `http://localhost:8080`.

## Deploy on Netlify
- Connect this GitHub repository to the existing Netlify site `haimechar-accountability-portal`.
- Build command: `echo 'Static site ready'`
- Publish directory: `.`
- The root `netlify.toml` contains build and security-header settings.
- Enable Netlify Forms form detection in the site's Forms settings, then redeploy. The static HTML form is named `public-interest-report`.
- Check the form is listed under Forms before accepting submissions.

## Privacy and moderation
Submissions are private to authorised site administrators in Netlify. Do not enable public APIs or publish raw submissions. The reporter's name and contact are optional. Contact permission and permission to consider a redacted public summary are separate opt-ins. Review all submissions manually, verify evidence independently, remove identifying details, seek a right of reply where appropriate, and publish only after editorial review. Delete unnecessary personal data on a documented retention schedule. Do not promise absolute anonymity: Netlify and network infrastructure may process technical metadata.

No upload field is enabled. Do not request national ID, bank details, passwords, private addresses or sensitive personal data. The site is an independent citizen initiative, not a government body or official Anti-Corruption Commission intake channel. It is not an emergency or law-enforcement service.

## Before public launch
- Confirm site owner/admin access and retention policy.
- Confirm Netlify Forms detection and test with a non-sensitive test entry; delete test data afterward.
- Configure notifications only to a confirmed, authorised address.
- Review privacy notice, local legal obligations, safeguarding and right-of-reply process with qualified local counsel.
- Publish a real correction contact only after it is staffed and monitored.
- Verify headers, HTTPS, mobile layout, keyboard navigation and all language strings after deployment.

No real cases, statistics, officials, partners or endorsements are included. Public reports remain empty until independently verified.