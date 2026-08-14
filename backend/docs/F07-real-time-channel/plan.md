# F07: Real-Time Message Channel — Implementation Plan (Image Support)

## Phase 1: Channel Event Updates

**Steps:**
1. Update `ConversationChannel.handle_in("new_message", ...)`
   - Accept `image_id` in payload (optional)
   - Pass to `Messages.create_message/3` or `Messages.create_message_with_image/4`
   - Include `image_id` in broadcasted `message:new` payload

2. Update broadcast payload structure
   - Add `image_id` field to `message:new` event
   - Add `last_message_image_id` to `conversation:updated` event

3. Update tests
   - Test broadcast with `image_id`
   - Test concurrent sends with images
   - Verify no image file transfer via channel (only image_id reference)

**Deliverables:**
- Channel handles image_id in new_message
- Broadcasts include image_id
- Tests passing

---

## Phase 2: Presence Integration (if needed)

**Steps:**
1. Verify presence tracking still works with images
   - User comes online → presence:state
   - User goes offline → presence:diff
   - No changes to presence logic

2. No code changes expected
   - Images don't affect presence

**Deliverables:**
- Presence tests still passing

---

## Summary

| Phase | Focus | Files |
|-------|-------|-------|
| 1 | Channel events, broadcasts | `conversation_channel.ex`, tests |
| 2 | Verify presence (no changes) | tests only |

**Note:** Heavy lifting is in F06 (file storage). F07 just threads through `image_id` reference.
