import { shallowRef, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryValue } from 'vue-router'

type InboxRouteQueryKey = 'conversation' | 'q'

export function useInboxRouteState() {
  const route = useRoute()
  const router = useRouter()

  const inboxSearchQuery = shallowRef(readQueryString(route.query.q))
  const selectedConversationId = shallowRef(readQueryString(route.query.conversation) || null)

  watch(
    () => route.query.q,
    (value) => {
      const nextQuery = readQueryString(value)

      if (inboxSearchQuery.value !== nextQuery) {
        inboxSearchQuery.value = nextQuery
      }
    },
  )

  watch(
    () => route.query.conversation,
    (value) => {
      const nextConversationId = readQueryString(value) || null

      if (selectedConversationId.value !== nextConversationId) {
        selectedConversationId.value = nextConversationId
      }
    },
  )

  // Both keys travel in one navigation: filtering also clears the selection, and
  // two `replace` calls in the same tick would each read a stale `route.query`,
  // so the second would drop what the first wrote.
  watch([inboxSearchQuery, selectedConversationId], ([query, conversationId]) => {
    const nextQuery = {
      ...route.query,
      q: query.trim() ? query : undefined,
      conversation: conversationId || undefined,
    }

    if (matchesQuery(nextQuery)) {
      return
    }

    void router.replace({ query: nextQuery })
  })

  function matchesQuery(nextQuery: Record<InboxRouteQueryKey, string | undefined>): boolean {
    return (['q', 'conversation'] as const).every(
      (key) => readQueryString(route.query[key]) === (nextQuery[key] ?? ''),
    )
  }

  return {
    inboxSearchQuery,
    selectedConversationId,
  }
}

function readQueryString(value: LocationQueryValue | LocationQueryValue[]): string {
  const firstValue = Array.isArray(value) ? value[0] : value

  return typeof firstValue === 'string' ? firstValue : ''
}
