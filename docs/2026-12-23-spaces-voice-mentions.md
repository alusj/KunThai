# Mentions, Switch button, who replied, voice posts (2026-12-23)

- **Mentions.** An alert opens the post or Swip it was written in. A mention in a
  comment opens the comments at that comment and marks it. The rule is
  `getNotificationPostTarget` (`notificationTargetService.js`). The phone (push)
  notification still opens the alerts list first.
- **Switch button.** `ProfileSwitcher.jsx` replaces the row of Spaces and the
  "Switch back" card on a person's own profile. With several Spaces the button leads
  to the one used last and the arrow opens the list. Invitations keep their own row.
- **Who replied.** The grey "!" (`SpaceReplyAuthorButton.jsx`) on a Space's replies in
  chat and comments asks `explore_space_reply_author()`; only the Space's owner and
  active administrators get an answer. Messages no longer carry the teammate's name,
  id or role (migration `20261223200000_space_reply_authors.sql`, run it before the
  app goes live). `sender_id` on a message and `user_id` on a comment are still
  readable by the app, which needs them to know whose message it is.
- **Voice posts.** `postVoicePlayer.js` owns one `<audio>` for every voice post;
  `postVoiceRules.js` holds the rules (60% on screen starts, under 25% stops, quiet
  after a pause, padlock over 10 seconds). `keepExploreAudio()` keeps a locked post
  playing when screens change and turns videos down under it. Replies, comments,
  chats and voice notes inside a repost do not start by themselves.
