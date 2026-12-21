# Cutroom

A local transcript-based editor for talking-head videos and podcasts. Cut pauses, review filler words, preview paired scenes and typography, and export a Final Cut Pro 7 XML timeline.

## Run on Windows

1. Install Python 3.13 and FFmpeg. Verify that python, ffmpeg and ffprobe are available in your terminal.
2. Run **Start-Studio.cmd**. First launch installs dependencies in .venv and downloads the small and small.en speech models plus the [Robust Video Matting](https://github.com/PeterL1n/RobustVideoMatting/releases/tag/v1.0.0) MobileNetV3 model. Allow several GB of free space.
3. Keep the terminal open while editing. Open the local URL it prints if the browser does not open automatically.

## Editing

Import a video with audio. Review yellow words before proceeding. Use **Auto highlight** to add suggestions alongside existing highlights or start fresh. Preview the scene and typography together before applying them. External visuals use the speaker footage until you supply media on Page 2.

Project files, local edits, exports, model weights and credentials stay outside version control. Back up the Projects folder separately. The repository includes stock metadata and links only. Account-linked preview videos and project-specific recommendations are omitted. License footage separately before use. Search and remote thumbnails require internet access.

## Cutroom 2.0.0

Use the moon or sun button to change appearance. The editor remembers the choice in the current browser origin. The updated interface uses system fonts and leaves rendered typography presets unchanged. Keep design.css beside Studio.py when moving the editor. Existing Cutroom projects can be opened by setting CUT_HOME to their Projects directory. Edit a project in only one version at a time.

## Cutroom 2.1.0 · Graphite

The editor opens in dark mode with graphite panels, ivory controls and champagne highlights. The sun and moon button switches appearances. Video artwork and exported colors are unchanged.

## Cutroom 2.2.0 · Ember

Red-orange accents on charcoal, with a new Cutroom C and play symbol. The same vector mark appears in the toolbar and the browser tab. Keep cutroom.svg alongside Studio.py.

## Ember 2.3.0

Page 1 follows the spoken word with a mint indicator. Scroll manually to stop tracking, then select Follow to resume. The active Following button is light blue.

New imports check for repeated sentences and false starts. Existing transcripts can use Remove retakes when matches are available. Review struck-through lines before export and use Restore takes to keep earlier deliveries. The detector uses wording, punctuation and timing and can mistake deliberate repetition for a retake.
