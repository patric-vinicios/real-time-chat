# F07: Real-Time Message Channel (with Image Support)

## 1. Component Overview

**Files:**
- `lib/api_web/channels/user_socket.ex` — WebSocket authentication
- `lib/api_web/channels/conversation_channel.ex` — message and image broadcast
- `test/api_web/channels/conversation_channel_test.exs` — channel tests

**Note:** This spec integrates image support. See `F06-message-images/spec.md` for image storage details.

## 2. Channel Topics

### `conversation:<conversation_id>`
Multiplayer channel for message and image exchange within a single conversation.

### `user:<user_id>`
Personal notification channel. Receives:
- `conversation:updated` — whenever any of the user's conversations receives a message (including images)
- `conversation:added` — when user is added to a group
- `presence:state` — initial presence snapshot
- `presence:diff` — when participants come online/offline
- `conversation:membership_revoked` — when removed from group

## 3. Events

### Inbound: `new_message`

**Payload:**
```json
{
  "body": "Check this out!",
  "image_id": null,
  "client_ref": "optimistic-123"
}
```

**Behavior:**
1. Persist message with image_id (if present)
2. Reply with `{:ok, %{message: {...}, client_ref: "optimistic-123"}}`
3. Broadcast `message:new` to topic (excluding sender)
4. Push `conversation:updated` to each participant's user topic

**Validation:**
- Body: 0–4000 chars (trimmed)
- Image: must exist if body is empty/missing
- Authorization: sender must be conversation participant

### Outbound: `message:new`

**Payload:**
```json
{
  "message": {
    "id": "uuid",
    "conversation_id": "uuid",
    "sender_id": "uuid",
    "sender_username": "@alice",
    "sender_name": "Alice",
    "body": "Check this out!",
    "image_id": null,
    "inserted_at": "2026-08-14T10:30:00Z"
  }
}
```

**Client handling:**
- If `image_id` is present, fetch from `/api/uploads/:image_id`
- Render text body and image
- Use `message.id` for deduplication

### Outbound: `conversation:updated`

**Payload:**
```json
{
  "conversation_id": "uuid",
  "last_message_preview": "Check this out!",
  "last_message_image_id": null,
  "last_message_sender_id": "uuid",
  "last_message_timestamp": "2026-08-14T10:30:00Z",
  "unread_indicator": true
}
```

**Client handling:**
- Update conversation list entry
- If image_id present, show image thumbnail link

## 4. Rate Limiting & Quotas

- Send rate limit: 20 messages (including images) per 10 seconds per user
- Payload size: 64KB max per frame

## 5. Testing Strategy

- Socket connect/disconnect with token
- Join authorization
- Message broadcast (text only)
- Message broadcast with image (no file transfer; image_id only)
- Rate limiting
- Concurrent sends
- Presence tracking

**Note:** Image file transfer happens via separate HTTP endpoint; channels only transmit image_id reference.
