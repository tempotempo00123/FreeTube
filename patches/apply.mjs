import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const patchesDir = path.dirname(fileURLToPath(import.meta.url))
const ftDir = path.resolve(process.argv[2] ?? 'ft')

function replaceOnce(text, search, replacement, label) {
  const first = text.indexOf(search)
  if (first === -1) {
    throw new Error(`Anchor not found: ${label}`)
  }
  if (text.indexOf(search, first + 1) !== -1) {
    throw new Error(`Anchor not unique: ${label}`)
  }
  return text.slice(0, first) + replacement + text.slice(first + search.length)
}

function edit(relativePath, transform) {
  const file = path.join(ftDir, relativePath)
  const before = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const after = transform(before)
  if (after === before) {
    throw new Error(`No change made to ${relativePath}`)
  }
  fs.writeFileSync(file, after)
  console.log('patched', relativePath)
}

// 1. Invidious comment avatar crash (authorThumbnails is undefined in current Invidious responses)
edit('src/renderer/helpers/api/invidious.js', (text) => {
  const helper = `function getInvidiousCommentAvatar(comment) {
  const url = comment.authorThumbnails?.at(-1)?.url ?? comment.authorThumbnail
  if (!url) {
    return null
  }
  const converted = youtubeImageUrlToInvidious(url)
  return converted.startsWith('/') && !converted.startsWith('//') ? getCurrentInstanceUrl() + converted : converted
}

`
  text = replaceOnce(
    text,
    'authorThumb: youtubeImageUrlToInvidious(comment.authorThumbnails.at(-1).url),',
    'authorThumb: getInvidiousCommentAvatar(comment),',
    'invidious avatar line'
  )
  return replaceOnce(
    text,
    'function parseInvidiousCommentData(response) {',
    helper + 'function parseInvidiousCommentData(response) {',
    'parseInvidiousCommentData'
  )
})

// 2. Comments vanishing after Invidious -> Local fallback (local continuation object was sent to Invidious)
edit('src/renderer/components/CommentSection/CommentSection.vue', (text) => {
  return replaceOnce(
    text,
    'async function getCommentDataInvidious() {',
    `async function getCommentDataInvidious() {
  if (nextPageToken.value != null && typeof nextPageToken.value === 'object') {
    // the current page token comes from the Local API fallback, so keep using the Local API
    return getCommentDataLocal(true)
  }
`,
    'getCommentDataInvidious'
  )
})

// 3. Local API helpers for chat replay
edit('src/renderer/helpers/api/local.js', (text) => {
  const extra = fs.readFileSync(path.join(patchesDir, 'local-chat-replay.js'), 'utf8')
  return text.trimEnd() + '\n\n' + extra
})

// 4. New component
const componentDir = path.join(ftDir, 'src/renderer/components/WatchVideoChatReplay')
fs.mkdirSync(componentDir, { recursive: true })
fs.copyFileSync(
  path.join(patchesDir, 'WatchVideoChatReplay.vue'),
  path.join(componentDir, 'WatchVideoChatReplay.vue')
)
console.log('added WatchVideoChatReplay component')

// 5. Register the component in the watch page script
edit('src/renderer/views/Watch/Watch.js', (text) => {
  text = replaceOnce(
    text,
    "import WatchVideoLiveChat from '../../components/watch-video-live-chat/watch-video-live-chat.vue'\n",
    "import WatchVideoLiveChat from '../../components/watch-video-live-chat/watch-video-live-chat.vue'\nimport WatchVideoChatReplay from '../../components/WatchVideoChatReplay/WatchVideoChatReplay.vue'\n",
    'Watch.js import'
  )
  return replaceOnce(
    text,
    "'watch-video-live-chat': WatchVideoLiveChat,\n",
    "'watch-video-live-chat': WatchVideoLiveChat,\n    'watch-video-chat-replay': WatchVideoChatReplay,\n",
    'Watch.js components'
  )
})

// 6. Show the component on the watch page
edit('src/renderer/views/Watch/Watch.vue', (text) => {
  return replaceOnce(
    text,
    '      <watch-video-playlist\n        v-if="watchingPlaylist"',
    `      <watch-video-chat-replay
        v-if="!isLoading && !hideLiveChat && !isLive && !isUpcoming && (isLiveContent || isPostLiveDvr || backendPreference === 'invidious')"
        :key="videoId"
        :video-id="videoId"
        :auto-load="isLiveContent"
        class="watchVideoSideBar watchVideoPlaylist"
        :class="{ theatrePlaylist: useTheatreMode }"
      />
      <watch-video-playlist
        v-if="watchingPlaylist"`,
    'Watch.vue sidebar'
  )
})
