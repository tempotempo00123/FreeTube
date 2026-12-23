// #region chat replay (added by patch)
let chatReplayInnertube = null

function parseChatReplayRuns(runs) {
  return (runs ?? []).map((run) => {
    if (run.emoji) {
      return {
        emojiUrl: run.emoji.image?.thumbnails?.[0]?.url ?? '',
        text: run.emoji.shortcuts?.[0] ?? run.emoji.emojiId ?? ''
      }
    }
    return { text: run.text ?? '' }
  })
}

function parseChatReplayItem(item) {
  const textMessage = item.liveChatTextMessageRenderer

  if (textMessage) {
    const badges = (textMessage.authorBadges ?? []).map((badge) => badge.liveChatAuthorBadgeRenderer).filter(Boolean)
    const iconTypes = badges.map((badge) => badge.icon?.iconType)
    const memberBadge = badges.find((badge) => badge.customThumbnail)

    return {
      id: textMessage.id,
      isSuperChat: false,
      author: {
        name: textMessage.authorName?.simpleText ?? '',
        thumbnailUrl: textMessage.authorPhoto?.thumbnails?.at(-1)?.url ?? '',
        isOwner: iconTypes.includes('OWNER'),
        isModerator: iconTypes.includes('MODERATOR'),
        isMember: !!memberBadge,
        badgeUrl: memberBadge?.customThumbnail?.thumbnails?.at(-1)?.url ?? '',
        badgeTooltip: memberBadge?.tooltip ?? ''
      },
      runs: parseChatReplayRuns(textMessage.message?.runs)
    }
  }

  const paidMessage = item.liveChatPaidMessageRenderer

  if (paidMessage) {
    return {
      id: paidMessage.id,
      isSuperChat: true,
      amount: paidMessage.purchaseAmountText?.simpleText ?? '',
      author: {
        name: paidMessage.authorName?.simpleText ?? '',
        thumbnailUrl: paidMessage.authorPhoto?.thumbnails?.at(-1)?.url ?? '',
        isOwner: false,
        isModerator: false,
        isMember: false,
        badgeUrl: '',
        badgeTooltip: ''
      },
      runs: parseChatReplayRuns(paidMessage.message?.runs)
    }
  }

  return null
}

/**
 * @param {string} videoId
 * @returns {Promise<{ id: 'top' | 'live', label: string, continuation: string }[]>} the available chat replay types (empty if the video has no chat replay)
 */
export async function getLocalChatReplayStart(videoId) {
  chatReplayInnertube = await createInnertube()

  const response = await chatReplayInnertube.actions.execute('/next', { videoId })
  const data = response?.data ?? response
  const renderer = data?.contents?.twoColumnWatchNextResults?.conversationBar?.liveChatRenderer

  if (!renderer) {
    return []
  }

  const options = []
  const subMenuItems = renderer.header?.liveChatHeaderRenderer?.viewSelector?.sortFilterSubMenuRenderer?.subMenuItems ?? []

  subMenuItems.slice(0, 2).forEach((item, index) => {
    const continuation = item.continuation?.reloadContinuationData?.continuation

    if (continuation) {
      options.push({
        id: index === 0 ? 'top' : 'live',
        label: item.title ?? (index === 0 ? 'Top chat replay' : 'Live chat replay'),
        continuation
      })
    }
  })

  if (options.length === 0) {
    const continuation = renderer.continuations?.[0]?.reloadContinuationData?.continuation

    if (continuation) {
      options.push({ id: 'top', label: 'Chat replay', continuation })
    }
  }

  return options
}

/**
 * @param {string} continuation
 * @param {number|null} offsetMs playback position to start from (only used with the initial continuation)
 */
export async function getLocalChatReplayChunk(continuation, offsetMs = null) {
  if (!chatReplayInnertube) {
    chatReplayInnertube = await createInnertube()
  }

  const args = { continuation }

  if (offsetMs != null) {
    args.currentPlayerState = { playerOffsetMs: String(Math.max(0, Math.floor(offsetMs))) }
  }

  const response = await chatReplayInnertube.actions.execute('/live_chat/get_live_chat_replay', args)
  const data = response?.data ?? response
  const liveChat = data?.continuationContents?.liveChatContinuation

  const messages = []

  for (const action of liveChat?.actions ?? []) {
    const replayAction = action.replayChatItemAction

    if (!replayAction) {
      continue
    }

    const offsetMsec = parseInt(replayAction.videoOffsetTimeMsec, 10)

    for (const innerAction of replayAction.actions ?? []) {
      const item = innerAction.addChatItemAction?.item
      const parsed = item ? parseChatReplayItem(item) : null

      if (parsed) {
        messages.push({ ...parsed, offsetMs: isNaN(offsetMsec) ? 0 : offsetMsec })
      }
    }
  }

  const nextContinuation = liveChat?.continuations
    ?.map((entry) => entry.liveChatReplayContinuationData?.continuation)
    .find(Boolean) ?? null

  return { messages, nextContinuation }
}
// #endregion chat replay
