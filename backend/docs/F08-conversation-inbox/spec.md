# F08: Conversation Inbox and Unread Tracking (with Image Support)

## 1. Component Overview

**Files:**
- `lib/api/conversations/context.ex` — inbox query with image support
- `lib/api_web/controllers/conversations_controller.ex` — list endpoint
- `test/api/conversations_test.exs` — inbox tests

**Note:** This spec integrates image support. See `F06-message-images/spec.md` for image storage details.

## 2. Inbox List Endpoint

### `GET /api/conversations`

**Response (200):**
```json
{
  "conversations": [
    {
      "id": "uuid",
      "type": "private",
      "title": "Alice",
      "counterpart_id": "uuid",
      "last_message_body": "Check this out!",
      "last_message_image_id": "uuid",
      "last_message_sender_id": "uuid",
      "last_message_timestamp": "2026-08-14T10:30:00Z",
      "unread_count": 2,
      "unread_overflow": false
    },
    {
      "id": "uuid",
      "type": "group",
      "title": "Product Team",
      "member_count": 5,
      "last_message_body": null,
      "last_message_image_id": "uuid",
      "last_message_sender_id": "uuid",
      "last_message_timestamp": "2026-08-14T10:25:00Z",
      "unread_count": 0,
      "unread_overflow": false
    }
  ]
}
```

**Query behavior:**
- Single LATERAL join for last message (including image_id)
- Ordered by `last_message_timestamp DESC`
- Unread count: messages after `last_read_at`, excluding sender
- Image preview: client fetches `/api/uploads/:last_message_image_id` if not null

## 3. Data Model Changes

**Query optimization:**
- Last message join now includes `image_id` field
- No additional queries needed; image serving is client-side via `/api/uploads/`

**Unread counting:**
- Same logic: `inserted_at > last_read_at AND sender_id != current_user`
- Images don't affect count (one message = one count unit, whether it has body or image)

## 4. Image Preview Handling

**Client workflow:**
1. Fetch `/api/conversations`
2. For each conversation with `last_message_image_id` not null:
   - Render image thumbnail link: `<img src="/api/uploads/{image_id}" />`
   - Or show placeholder and lazy-load

**Performance:**
- Single inbox query (no N+1)
- Image downloading is lazy and client-side
- Cache headers on image endpoint: `public, max-age=31536000`

## 5. Unread Tracking

No changes to unread marking logic:
- `POST /api/conversations/:id/read` still works
- Sets `last_read_at` and returns `unread_count: 0`
- Images don't alter semantics

## 6. Testing Strategy

- Inbox with text-only messages
- Inbox with images and text
- Inbox with image-only messages
- Last message preview includes image_id
- Unread count correct regardless of whether last message has image
- Concurrent message sends (with/without images) preserve order

**Fixtures:**
- Seeded conversations with mixed text/image messages
