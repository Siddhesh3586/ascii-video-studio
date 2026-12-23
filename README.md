# GlyphCast — ASCII Video Studio

**Live:** https://siddhesh3586.github.io/ascii-video-studio/

Video ko aksharon mein badlo. GlyphCast turns video, webcam and still
images into live ASCII art, entirely in the browser — inspired by the
classic idea of playing video as ASCII characters in a terminal,
rebuilt as a premium web studio.

## Features
- **Four sources:** built-in animated demo scene (renders instantly, no
  upload or permission), video upload (file picker + drag-and-drop,
  play/pause, seek, loop, mute), webcam (`getUserMedia`, mirror toggle,
  camera stops when you switch tabs), and still-image upload
- **Real ASCII engine:** each frame is sampled to a grid, luminance is
  mapped to characters with correct character-cell aspect ratio, drawn
  on canvas with row-batched rendering, live measured FPS / grid /
  chars-per-frame stats, and auto quality that steps resolution down
  if a phone struggles, so playback stays smooth
- **5 character sets:** Classic `@%#*+=-:.`, Blocks `█▓▒░`, Binary `10`,
  Dots `●•·`, Code `</>{}[]#*+=`
- **5 colour modes:** Terminal Green, Amber, Newsprint (dark ink on
  cream), Full Colour (sampled RGB per cell), Grayscale
- **One-tap presets:** Matrix Terminal, Retro Amber, Newsprint,
  Colour Pop
- **Fine-tune:** resolution 60–180 columns, contrast, brightness,
  invert
- **Export:** PNG snapshot, WebM recording of the ASCII stage
  (`canvas.captureStream` + `MediaRecorder`, with an honest
  unsupported-browser state), and copyable ASCII text frame
- **Private by design:** video, image and camera never leave the
  browser; nothing is uploaded. Only style settings persist in
  `localStorage`

Built with plain HTML, CSS and vanilla JavaScript. Mobile-first: a
compact sticky preview (30dvh, expandable to 58dvh with the
"Bada preview" toggle) keeps the preset/charset/colour/slider edit
options visible and tappable below it while a video plays, with the
play/seek/loop/mute transport pinned inside the stage; phone-sized
defaults, a rendered-cell budget for portrait video, and 24 FPS
steady pacing on phones. No external fonts, libraries or network
requests.
