# F06x: Message Image Attachments — Implementation Plan

## Phase 1: Database Schema & Domain Model

**Steps:**
1. Create migration: `20260814120000_add_message_images_table.exs`
   - Create `message_images` table with schema
   - Add `image_id` column to `messages` table
   - Create index on `(conversation_id, inserted_at)` for image lookups
   
2. Define `Api.Messages.MessageImage` schema
   - Fields: `id`, `message_id`, `filename`, `content_type`, `file_size`, `image_height`, `image_width`, `inserted_at`
   - Validations: content_type in allowed list, file_size > 0
   
3. Update `Api.Messages.Message` schema
   - Add `:image_id` field (UUID, nullable)
   - Update changeset to accept `image_id`
   - Remove required body when image_id present

4. Create `Api.Messages.UploadHandler` module
   - Function: `save_upload/2` — accepts multipart upload, saves file, returns image metadata
   - Function: `get_upload/2` — retrieves image file and metadata
   - Function: `validate_image/1` — checks format, size, dimensions

**Deliverables:**
- Migration applied
- Two schemas in `lib/api/messages/`
- New `UploadHandler` module with storage logic
- `priv/uploads/` directory created
- Tests passing for schemas

---

## Phase 2: Upload Endpoint & File Serving

**Steps:**
1. Create `ApiWeb.UploadsController`
   - `GET /api/uploads/:image_id` — fetch image by ID
   - Authorization: current_user must share conversation with message sender
   - Response: binary with correct Content-Type and cache headers

2. Update `ApiWeb.MessagesController`
   - Add `upload/2` handler for `POST /api/conversations/:id/messages/upload`
   - Parse multipart: extract `body` and `image` file
   - Call `Messages.create_message_with_image/4`
   - Return 201 with message + image metadata

3. Update `ApiWeb.Router`
   - Add route: `post "/api/conversations/:id/messages/upload", MessagesController, :upload`
   - Add route: `get "/api/uploads/:image_id", UploadsController, :show`

4. Update authorization checks
   - Verify caller is participant before allowing upload
   - Verify caller shares conversation before allowing image fetch

**Deliverables:**
- Two controller endpoints working
- Routes registered
- Tests for upload and fetch
- Multipart parsing tests

---

## Phase 3: Message Creation with Images

**Steps:**
1. Update `Api.Messages.create_message/3`
   - Add `image_id` parameter (optional)
   - Validate: body + image not both empty
   - Broadcast includes `image_id` in payload

2. Create `Api.Messages.create_message_with_image/4`
   - New function combining multipart upload + message creation
   - Atomic: upload and message insert in single transaction
   - On failure: cleanup uploaded file

3. Update `Api.Messages.Message` factory
   - Add `:image_id` as optional field in factory

4. Channel integration (F07)
   - Update `new_message` event handler in `ConversationChannel`
   - Accept and pass through `image_id`
   - Broadcast `message:new` includes `image_id`

**Deliverables:**
- Message creation supports images
- Channel broadcasts image_id
- Tests for concurrent uploads
- Tests for atomic transaction behavior

---

## Phase 4: Inbox & Search Integration (F08, F09)

**Steps:**
1. Update `Api.Conversations.list_conversations/2`
   - Lateral join now includes last message's `image_id`
   - Return `last_message_image_id` in response

2. Update response schema in `ConversationsController`
   - Add `last_message_image_id` field to conversation entry
   - Client can fetch thumbnail from `/api/uploads/:image_id`

3. Update search (F09)
   - Search results include `image_id` for matching messages
   - No changes to full-text index (only searches text body)

4. Update history endpoint (F06)
   - Messages returned by history include `image_id` field

**Deliverables:**
- Inbox includes image IDs
- Search includes image IDs
- History includes image IDs
- Tests for all three endpoints with image messages

---

## Phase 5: Validation & Seeding

**Steps:**
1. Update seed script
   - Add sample images to demo messages
   - Create image files in `priv/uploads/` during seed
   - Reference image files in seeded messages

2. Validation tests
   - Invalid image formats rejected
   - Oversized images rejected
   - Concurrent uploads don't collide

3. Run full test suite
   - `mix test` passes
   - `mix precommit` passes

**Deliverables:**
- Seeded demo includes images
- All tests pass with 80%+ coverage
- No warnings or errors

---

## Summary

| Phase | Focus | Estimated Scope |
|-------|-------|-----------------|
| 1 | Schema, domain model | migrations, schemas, upload handler |
| 2 | HTTP endpoints, file serving | controllers, routes, auth |
| 3 | Message creation, channel broadcast | business logic, channel integration |
| 4 | Inbox & search integration | query updates, response schemas |
| 5 | Validation & seeding | tests, seed data, coverage |

**Total phases**: 5  
**Files touched**: ~12  
**New files**: ~5  
**Database changes**: 1 table, 1 column addition
