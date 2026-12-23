<template>
  <ft-card
    class="card relative"
    :class="{ chatLoaded: isChatShown }"
  >
    <div
      v-if="!started"
      class="messageContainer"
    >
      <p class="message">
        Load the chat replay for this video, if it was a livestream or premiere with chat.
      </p>
      <ft-button
        label="Load chat replay"
        class="enableLiveChat"
        @click="start"
      />
    </div>
    <ft-loader
      v-else-if="isLoading"
    />
    <div
      v-else-if="unavailable || errorMessage"
      class="messageContainer"
    >
      <p class="message">
        {{ unavailable ? 'No chat replay is available for this video.' : errorMessage }}
      </p>
    </div>
    <div
      v-else
      class="relative chatBody"
    >
      <div class="header">
        <h4>Chat replay</h4>
        <select
          v-if="options.length > 1"
          class="modeSelect"
          aria-label="Chat replay type"
          :value="selectedId"
          @change="changeMode($event.target.value)"
        >
          <option
            v-for="option in options"
            :key="option.id"
            :value="option.id"
          >
            {{ option.label }}
          </option>
        </select>
      </div>
      <div
        ref="chat"
        class="replayComments"
        @scroll="onScroll"
      >
        <p
          v-if="visible.length === 0"
          class="message"
        >
          Chat messages will appear here as the video plays.
        </p>
        <div
          v-for="message in visible"
          :key="message.key"
          class="comment"
          :class="{ superChat: message.isSuperChat }"
        >
          <img
            v-if="message.author.thumbnailUrl"
            :src="message.author.thumbnailUrl"
            class="channelThumbnail"
            alt=""
          >
          <p class="chatContent">
            <span
              class="channelName"
              :class="{
                member: message.author.isMember,
                moderator: message.author.isModerator,
                owner: message.author.isOwner
              }"
            >
              {{ message.author.name }}
            </span>
            <img
              v-if="message.author.badgeUrl"
              :src="message.author.badgeUrl"
              :title="message.author.badgeTooltip"
              class="badgeImage"
              alt=""
            >
            <span
              v-if="message.isSuperChat"
              class="donationAmount"
            >
              {{ message.amount }}
            </span>
            <template
              v-for="(run, runIndex) in message.runs"
              :key="runIndex"
            >
              <img
                v-if="run.emojiUrl"
                :src="run.emojiUrl"
                :alt="run.text"
                class="emoji"
              >
              <span v-else>{{ run.text }}</span>
            </template>
          </p>
        </div>
      </div>
    </div>
  </ft-card>
</template>

<script>
import { defineComponent, nextTick } from 'vue'
import FtLoader from '../ft-loader/ft-loader.vue'
import FtCard from '../ft-card/ft-card.vue'
import FtButton from '../ft-button/ft-button.vue'
import { getLocalChatReplayChunk, getLocalChatReplayStart } from '../../helpers/api/local'

const MAX_VISIBLE = 100
const TICK_MS = 500
const PREFETCH_MS = 30000
const FORWARD_JUMP_MS = 15000

export default defineComponent({
  name: 'WatchVideoChatReplay',
  components: {
    'ft-loader': FtLoader,
    'ft-card': FtCard,
    'ft-button': FtButton
  },
  props: {
    videoId: {
      type: String,
      required: true
    },
    autoLoad: {
      type: Boolean,
      default: false
    }
  },
  data: function () {
    return {
      started: false,
      isLoading: false,
      unavailable: false,
      errorMessage: '',
      stayAtBottom: true,
      visible: [],
      options: [],
      selectedId: 'top'
    }
  },
  computed: {
    isChatShown: function () {
      return this.started && !this.isLoading && !this.unavailable && !this.errorMessage
    }
  },
  created: function () {
    let savedMode = null
    try {
      savedMode = localStorage.getItem('chatReplayMode')
    } catch { }
    this.selectedId = savedMode === 'live' ? 'live' : 'top'

    this.replay = {
      destroyed: false,
      initial: null,
      next: null,
      buffer: [],
      bufferStart: 0,
      bufferEnd: 0,
      exhausted: false,
      fetching: false,
      generation: 0,
      shownKey: '',
      timer: null,
      counter: 0
    }

    if (this.autoLoad) {
      this.start()
    }
  },
  beforeUnmount: function () {
    this.replay.destroyed = true
    clearInterval(this.replay.timer)
  },
  methods: {
    start: async function () {
      if (this.started) {
        return
      }

      this.started = true
      this.isLoading = true

      try {
        const options = await getLocalChatReplayStart(this.videoId)

        if (this.replay.destroyed) {
          return
        }

        if (options.length === 0) {
          this.unavailable = true
          this.isLoading = false
          return
        }

        this.options = options

        if (!options.some((option) => option.id === this.selectedId)) {
          this.selectedId = options[0].id
        }

        this.replay.initial = options.find((option) => option.id === this.selectedId).continuation
        this.isLoading = false

        await this.loadFrom(this.currentMs())

        if (!this.replay.destroyed) {
          this.replay.timer = setInterval(() => this.tick(), TICK_MS)
        }
      } catch (error) {
        console.error(error)
        this.errorMessage = `Chat replay error: ${error}`
        this.isLoading = false
      }
    },

    changeMode: function (id) {
      const option = this.options.find((entry) => entry.id === id)

      if (!option) {
        return
      }

      this.selectedId = id
      try {
        localStorage.setItem('chatReplayMode', id)
      } catch { }

      this.replay.initial = option.continuation
      this.loadFrom(this.currentMs())
    },

    currentMs: function () {
      const video = document.querySelector('.videoPlayer video') ?? document.querySelector('video')
      return video ? Math.floor(video.currentTime * 1000) : 0
    },

    loadFrom: async function (ms) {
      const replay = this.replay
      const generation = ++replay.generation

      replay.buffer = []
      replay.next = null
      replay.exhausted = false
      replay.bufferStart = ms
      replay.bufferEnd = ms
      replay.shownKey = ''
      replay.fetching = true
      this.visible = []

      try {
        const { messages, nextContinuation } = await getLocalChatReplayChunk(replay.initial, ms)

        if (generation === replay.generation && !replay.destroyed) {
          this.addChunk(messages, nextContinuation)
        }
      } catch (error) {
        console.error(error)
        if (generation === replay.generation && !replay.destroyed) {
          this.errorMessage = `Chat replay error: ${error}`
        }
      } finally {
        if (generation === replay.generation) {
          replay.fetching = false
        }
      }
    },

    fetchMore: async function () {
      const replay = this.replay
      const generation = replay.generation

      replay.fetching = true

      try {
        const { messages, nextContinuation } = await getLocalChatReplayChunk(replay.next)

        if (generation === replay.generation && !replay.destroyed) {
          this.addChunk(messages, nextContinuation)
        }
      } catch (error) {
        console.error(error)
        if (generation === replay.generation) {
          replay.exhausted = true
        }
      } finally {
        if (generation === replay.generation) {
          replay.fetching = false
        }
      }
    },

    addChunk: function (messages, nextContinuation) {
      const replay = this.replay

      for (const message of messages) {
        message.key = `${message.id ?? ''}-${replay.counter++}`
        replay.buffer.push(message)
        if (message.offsetMs > replay.bufferEnd) {
          replay.bufferEnd = message.offsetMs
        }
      }

      if (messages.length === 0) {
        replay.bufferEnd += 5000
      } else {
        replay.buffer.sort((a, b) => a.offsetMs - b.offsetMs)
      }

      replay.next = nextContinuation
      replay.exhausted = !nextContinuation
    },

    tick: function () {
      const replay = this.replay
      const ms = this.currentMs()

      if (ms < replay.bufferStart - 1000 || ms > replay.bufferEnd + FORWARD_JUMP_MS) {
        if (!replay.exhausted || ms < replay.bufferStart - 1000) {
          this.loadFrom(ms)
          return
        }
      }

      if (!replay.fetching && !replay.exhausted && replay.next && ms + PREFETCH_MS > replay.bufferEnd) {
        this.fetchMore()
      }

      this.updateVisible(ms)
    },

    updateVisible: function (ms) {
      const buffer = this.replay.buffer

      let low = 0
      let high = buffer.length - 1
      let index = -1

      while (low <= high) {
        const middle = (low + high) >> 1

        if (buffer[middle].offsetMs <= ms) {
          index = middle
          low = middle + 1
        } else {
          high = middle - 1
        }
      }

      const key = `${index}:${buffer.length}`

      if (key === this.replay.shownKey) {
        return
      }

      this.replay.shownKey = key
      this.visible = index < 0 ? [] : buffer.slice(Math.max(0, index - MAX_VISIBLE + 1), index + 1)

      if (this.stayAtBottom) {
        nextTick(() => {
          const element = this.$refs.chat
          if (element) {
            element.scrollTop = element.scrollHeight
          }
        })
      }
    },

    onScroll: function () {
      const element = this.$refs.chat
      if (element) {
        this.stayAtBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 40
      }
    }
  }
})
</script>

<style scoped>
.messageContainer {
  padding: 20px;
  text-align: center;
}

.message {
  margin: 8px 0;
}

.chatBody {
  display: flex;
  flex-direction: column;
}

.header {
  align-items: center;
  display: flex;
  gap: 8px;
  justify-content: space-between;
  padding: 0 8px;
}

.header h4 {
  margin-block: 8px;
}

.modeSelect {
  background-color: var(--card-bg-color);
  border: 1px solid var(--primary-color);
  border-radius: 4px;
  color: var(--primary-text-color);
  padding: 4px 8px;
}

.replayComments {
  block-size: 445px;
  flex: 1 1 auto;
  min-block-size: 0;
  overflow-y: auto;
  padding: 0 8px;
}

.comment {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 4px 0;
}

.channelThumbnail {
  flex-shrink: 0;
  block-size: 24px;
  inline-size: 24px;
  border-radius: 50%;
}

.chatContent {
  margin: 0;
  overflow-wrap: anywhere;
}

.channelName {
  margin-inline-end: 6px;
  font-weight: bold;
  opacity: 0.8;
}

.channelName.member {
  color: #2ba640;
}

.channelName.moderator {
  color: #5e84f1;
}

.channelName.owner {
  padding: 0 4px;
  border-radius: 3px;
  background-color: #ffd600;
  color: #000;
  opacity: 1;
}

.badgeImage {
  block-size: 16px;
  inline-size: 16px;
  margin-inline-end: 6px;
  vertical-align: middle;
}

.emoji {
  block-size: 1.4em;
  inline-size: 1.4em;
  vertical-align: middle;
}

.superChat {
  margin: 4px 0;
  padding: 6px;
  border-radius: 6px;
  background-color: var(--primary-color);
  color: #fff;
}

.donationAmount {
  margin-inline-end: 6px;
  font-weight: bold;
}
</style>
