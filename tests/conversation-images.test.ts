import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { imageCommitCaption, imageDraftsSendable, messageText } from "../app/lib/messaging/conversation-images.ts";
import { MESSAGE_FIELDS } from "../app/lib/messaging/message-history.ts";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

test("image captions stay empty only for a real image and never clear text by accident", () => {
  assert.equal(messageText(null), "");
  assert.equal(messageText(undefined), "");
  assert.equal(messageText("hello"), "hello");
  assert.equal(imageCommitCaption(""), "");
  assert.equal(imageCommitCaption("  hello  "), "  hello  ");
  assert.equal(imageCommitCaption("   "), "");
  assert.equal(imageDraftsSendable("hello", []), true);
  assert.equal(imageDraftsSendable("", []), false);
  assert.equal(imageDraftsSendable("   ", []), false);
  assert.equal(imageDraftsSendable("", [{ status: "ready" }]), true);
  assert.equal(imageDraftsSendable("   ", [{ status: "ready" }]), false);
  assert.equal(imageDraftsSendable("caption", [{ status: "uploading" }]), false);
  assert.equal(imageDraftsSendable("caption", [{ status: "ready" }, { status: "ready" }, { status: "ready" }, { status: "ready" }, { status: "ready" }]), false);
  assert.equal(MESSAGE_FIELDS, "id,sender_id,body,created_at,delivered_at,read_at,reply_to_message_id,edited_at,deleted_at");
});

test("conversation image delivery does not use the profile photo bucket or message columns", () => {
  const roots = [
    new URL("../app/api/conversation-media", import.meta.url),
    new URL("../app/api/reports", import.meta.url),
    new URL("../app/api/staff/reports", import.meta.url),
  ];
  const files = roots.flatMap((root) => walk(root.pathname));
  files.push(new URL("../app/lib/messaging/conversation-media-server.ts", import.meta.url).pathname);
  for (const file of files) {
    if (!file.endsWith(".ts")) continue;
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /joyheart-profile-photos/);
    assert.doesNotMatch(source, /signedUrl/);
  }
  const migration = readFileSync(new URL("../supabase/migrations/20261218190000_joyheart_conversation_images.sql", import.meta.url), "utf8");
  assert.match(migration, /messages_body_requires_image/);
  assert.match(migration, /conversation_media_captionless_guard/);
  assert.match(migration, /hashtextextended\(p_actor::text, 481517\)/);
  assert.match(migration, /joyheart-conversation-media/);
  assert.match(migration, /media\.message_id = v_message/);
  assert.match(migration, /joyheart_media_pending_resume/);
  assert.doesNotMatch(migration, /alter publication supabase_realtime/i);
  const client = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
  assert.match(client, /joyheart_send_message/);
  assert.match(client, /joyheart_commit_image_message/);
  assert.match(client, /messageText\(message\.body\)/);
  assert.match(client, /typeof width !== "number"/);
  const upload = readFileSync(new URL("../app/api/conversation-media/images/route.ts", import.meta.url), "utf8");
  assert.match(upload, /joyheart_media_pending_resume/);
  assert.match(upload, /readStoredObject/);
  assert.doesNotMatch(upload, /resumed:\s*true/);
  const staff = readFileSync(new URL("../app/components/staff/StaffReportReview.tsx", import.meta.url), "utf8");
  assert.match(staff, /image\.message_id === reportedMessageId/);
  assert.match(staff, /if \(!reportedMessageId\)/);
});
