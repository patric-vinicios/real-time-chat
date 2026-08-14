<template>
  <img
    v-if="entry?.status === 'ready' && entry.url"
    :src="entry.url"
    :alt="alt"
    class="mb-2 block max-h-72 max-w-full rounded-md object-contain"
  />
  <p
    v-else-if="entry?.status === 'error'"
    class="mb-2 rounded-md px-3 py-4 text-center text-[13px]"
    :class="side === 'out' ? 'bg-white/10 text-white' : 'bg-[#f5f5f5] text-[#737373]'"
  >
    Nao foi possivel carregar a imagem.
  </p>
  <div
    v-else
    class="mb-2 h-40 w-full animate-pulse rounded-md"
    :class="side === 'out' ? 'bg-white/20' : 'bg-[#ededed]'"
    role="status"
    aria-label="Carregando imagem"
  />
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, watch } from 'vue'

import { useMessageImagesStore } from '../messaging.images.store'

const props = withDefaults(
  defineProps<{
    imageId: string
    token: string | null
    side: 'in' | 'out'
    alt?: string
  }>(),
  {
    alt: 'Imagem da mensagem',
  },
)

const store = useMessageImagesStore()
const { entries } = storeToRefs(store)
const entry = computed(() => entries.value[props.imageId] ?? null)

watch(
  () => [props.imageId, props.token] as const,
  ([imageId, token]) => {
    if (token) {
      void store.load(imageId, token)
    }
  },
  { immediate: true },
)
</script>
