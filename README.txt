SlabReady - free card pre-grader
================================

A static website: no server, no account, no AI service. Everything runs in the
visitor's browser and their photos never leave their device.

What's in this folder
  index.html        the page
  style.css         the look
  js/formats.js     turns HEIC, PNG, TIFF, WebP... into JPG
  js/detect.js      finds the card in the photo and straightens it
  js/analyze.js     measures centering, corner and edge whitening, photo quality
  js/grade.js       turns measurements into PSA, BGS, CGC, TAG and SGC estimates
  js/lightscan.js   the simulated low-angle light / scratch finder images
  js/app.js         page logic
  vendor/           HEIC and TIFF decoders (open source, licenses included)

Put it online for free - Netlify Drop (easiest)
  1. Unzip this file so you have a "slabready" folder.
  2. Go to https://app.netlify.com/drop
  3. Drag the whole "slabready" folder onto the page.
  4. You get a live link ending in .netlify.app straight away.
  5. Sign up (free) and claim the site, or it is removed after about an hour.
  To update later: open the site in your Netlify dashboard, go to Deploys,
  and drag the updated folder onto the drop area.

Or GitHub Pages
  1. Create a free GitHub account and a new PUBLIC repository.
  2. Click "Add file" > "Upload files" and drag in everything inside the
     "slabready" folder (index.html must be at the top level). Commit.
  3. Settings > Pages > Source: "Deploy from a branch", branch "main", folder "/ (root)".
  4. Your site appears at https://<your-username>.github.io/<repository-name>/
     (it can take a few minutes).

Trying it on your own computer
  Opening index.html directly works for JPG and PNG. HEIC photos need the site
  to be served from a web address (any of the hosts above), because browsers
  block that converter on local files.

Notes
  - Grades are estimates from photos, not a guarantee.
  - Grading standards change; check each company's site before submitting.
  - SlabReady isn't affiliated with PSA, Beckett, CGC, TAG or SGC.
