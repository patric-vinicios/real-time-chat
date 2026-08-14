# F06x: Message Image Attachments

## 1. Component Overview

**Files created/modified:**
- `lib/api/messages/schemas/message.ex` — add `image_id` field, update validations
- `lib/api/messages/schemas/message_image.ex` (new) — schema for image metadata
- `lib/api/messages/context.ex` — add `create_message_with_image/4` and image storage logic
- `priv/repo/migrations/*_add_message_images_table.exs` (new) — create `message_images` table
- `lib/api_web/controllers/messages_controller.ex` — add `POST /api/conversations/:id/messages/upload` endpoint
- `lib/api_web/controllers/uploads_controller.ex` (new) — add `GET /api/uploads/:image_id` endpoint
- `lib/api_web/channels/conversation_channel.ex` — handle `new_message` with image_id
- `lib/api/messages/upload_handler.ex` (new) — image file handling (save, retrieve, delete)
- `test/api/messages_test.exs` — image attachment tests

**External concerns:**
- Elixir multipart form parsing (built into Plug, already available)
- Image dimension detection (add `:identify` or similar if needed)

## 2. Data Model

### `message_images` Table
```sql
CREATE TABLE message_images (
  id UUID PRIMARY KEY,
  message_id UUID NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  filename VARCHAR(255) NOT NULL,
  content_type VARCHAR(100) NOT NULL,
  file_size INTEGER NOT NULL,
  image_height INTEGER,
  image_width INTEGER,
  inserted_at TIMESTAMP NOT NULL
);
```

### `messages` Table Update
```sql
ALTER TABLE messages ADD COLUMN image_id UUID REFERENCES message_images(id);
```

### Image Storage Path
- Upload directory: `priv/uploads/`
- Filename format: `{uuid}.{extension}` (e.g., `550e8400-e29b-41d4-a716-446655440000.jpg`)
- URL: `/api/uploads/{image_id}`

## 3. API Contracts

### Upload Endpoint: `POST /api/conversations/:id/messages/upload`

**Request:**
```
multipart/form-data:
  - body: string (0–4000 chars, optional)
  - image: binary file (required if body empty; JPEG/PNG/GIF/WebP; max 5MB)
```

**Success Response (201):**
```json
{
  "message": {
    "id": "uuid",
    "conversation_id": "uuid",
    "sender_id": "uuid",
    "sender_username": "@alice",
    "sender_name": "Alice",
    "body": "Check this out!",
    "image_id": "uuid",
    "inserted_at": "2026-08-14T10:30:00Z"
  }
}
```

**Error Responses:**
- 400 — malformed multipart, no image field
- 400 — invalid image format
- 413 — image exceeds 5MB
- 422 — body + image both missing, or body too long
- 403 — caller not a participant

### Fetch Image: `GET /api/uploads/:image_id`

**Response (200):**
- Content-Type: image/jpeg | image/png | image/gif | image/webp
- Binary image data
- Cache-Control: public, max-age=31536000 (immutable)

**Error Responses:**
- 404 — image not found
- 403 — caller shares no conversation with message sender (privacy)

## 4. Business Rules

1. **Attachment optionality**: A message must have either `body` or `image` (or both); empty messages are rejected
2. **One image per message**: Maximum one image attachment per message
3. **Immutability**: Once saved, images cannot be edited, deleted, or replaced
4. **Privacy**: Images are only accessible to conversation participants
5. **Supported formats**: JPEG, PNG, GIF, WebP (validated by magic bytes, not extension)
6. **File size**: Maximum 5MB per image
7. **Storage**: Stored in `priv/uploads/` on the server filesystem; survives restarts
8. **Metadata**: Image dimensions (height/width) are extracted and stored for client layout

## 5. Authorization

- **Upload**: Only conversation participants can upload images
- **Retrieve**: Only users who participate in the conversation containing the message can download the image

## 6. Testing Strategy

**Unit tests:**
- Image validation (format, size, dimensions)
- Multipart parsing
- File storage and retrieval
- Metadata extraction
- Invalid image rejection

**Integration tests:**
- E2E upload + fetch
- Authorization checks (non-participants blocked)
- Broadcast includes image_id
- Inbox preview includes image_id
- Concurrent uploads don't collide

**Fixtures:**
- Sample image files (small JPG, PNG, GIF)
- Factory extension: `message_image_factory/0`

## 7. Assumptions & Decisions

- **No image processing**: Store original files as-is; resizing/thumbnailing is client-side concern
- **Local storage only**: No cloud integration (can be added later)
- **Synchronous upload**: No background job queue; upload completes before response
- **No virus scanning**: Out of scope for this iteration
