# F08: Conversation Inbox and Unread Tracking — Implementation Plan (Image Support)

## Phase 1: Query Updates

**Steps:**
1. Update `Conversations.list_conversations/2`
   - Modify lateral join to include `image_id` from last message
   - Return `last_message_image_id` field in results

2. Update response controller
   - Rename/add field in JSON response: `last_message_image_id`
   - Ensure image_id is null-safe in serialization

3. Update tests
   - Test inbox with text-only message
   - Test inbox with image message (last_message_image_id populated)
   - Test inbox with mixed conversations

**Deliverables:**
- Inbox query includes image_id
- HTTP response includes image_id
- Tests passing

---

## Phase 2: Validation & Integration

**Steps:**
1. Run full test suite
   - Inbox tests pass
   - No N+1 queries
   - Unread counts still correct

2. Integration tests
   - Message with image appears in inbox
   - Image_id shown in last message

3. Seed data update
   - Demo conversations include image messages
   - Verify preview shows image_id

**Deliverables:**
- All tests passing
- Seeded inbox includes images
- 80%+ coverage

---

## Summary

| Phase | Focus | Files |
|-------|-------|-------|
| 1 | Query and response updates | `conversations_context.ex`, `controller` |
| 2 | Validation and seeding | tests, seed script |

**Note:** Minimal changes to F08. Image serving is client-side; inbox just references image_id.
