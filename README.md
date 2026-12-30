# Cutroom 3.10.7 · Jesse Massey

[Open Jesse’s private Cutroom editor](https://jesse-massey-cutroom.regal-frost-7736.chatgpt.site/) · [Development branch](https://github.com/jessemassey801/cutroom/tree/main) · [3.9.6 rollback](https://github.com/jessemassey801/cutroom/tree/backup/jesse-3.9.6-cc26cad) · [3.9.2 rollback](https://github.com/jessemassey801/cutroom/tree/cutroom-v3.9)

Jesse Massey maintains this edition on `main`. This edition incorporates [Cutroom v3.10.7 by raflytambunan77](https://github.com/raflytambunan77/cutroom/tree/f1745881f0dd267ae8d1d8b578b36f005040698f). Review upstream changes individually. Do not automatically merge or deploy upstream releases.

## First cuts

Run this workflow for every new video, including batch work.

1. Keep the original file. Import on Transcript and use the original audio or a timed transcript.
2. Before creating a review link, keep the last matching take, remove failed starts and recording directions, cut vocal fillers including uh, um, uhm and erm, and remove immediate repeats. Shorten measured pauses longer than 0.60 seconds to 0.10 seconds (three ticks at 30 fps). Keep ambiguous words available for review. These settings apply on import.
3. Check changed endings and listen at the joins. Automatic detection can miss rephrased takes or untranscribed speech. For assisted batches, check the cleaned timeline, script and preview before publishing. Never send an uncut substitute when processing fails.
4. Share the cleaned draft with its timed transcript. Automatic sharing runs after cleanup when tracker sync is enabled. To inspect before upload, stop automatic sharing in Links, then use Review to publish manually. For later revisions choose **Publish to same link**. Keep the private owner file separate from the transfer.
5. In **JM/BC Content HQ → All Videos**, match by **Edit Link**. For a new row set **Project Name** to the clip name, **Status** to **Needs Script Edits**, and **Edit Link** to the hosted review URL. Verify the latest version and avoid duplicates. Leave Platform, Drive Link and Publish Date alone. For manual batch runs, use the connected Notion workspace to perform this step.

## Private deployment and Notion

The private site requires the owner's sign-in. Review URLs inherit site access. The old site and its links have independent storage. Open an existing review on its original host. Use Devices → File transfer to bring a project to this site. Previous timing decisions survive the transfer.

For automatic tracker entries, configure the private Site's server secrets `SOURCE_ID` (tracker data source) and `NOTION_TOKEN` (a Notion internal connection with read and insert access to that tracker only). Never commit credentials. With both configured, new imports automatically upload a cleaned review and sync its link. Use Links → Notion sync to disable this per browser or retry a pending sync. Do not expose this server configuration on a public site. The optional Apps Script workflow in [sync.txt](dist/client/sync.txt) needs a separately reachable host and its own pairing.

## Maintenance

Use Node 22 or newer and run `node --test tests/*.test.mjs` before release. Deploy the tracked `.openai/hosting.json`, `dist/client` and `dist/server` together with the R2 binding `BUCKET`. GitHub commits alone do not publish the Site. Keep the version manifest, page metadata, README and asset versions aligned. Tag tested releases in this repository, starting with `v3.9.6`. Keep footage, project transfers, review credentials and local development files out of Git.

See the [browser reference and library credits](dist/client/README.txt) for playback, history, device sync and export.
