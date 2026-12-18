-- Safety nets for the two public media buckets that had none (media plan,
-- step 4). The app already shrinks photos and videos before upload
-- (src/Backend/services/media/prepareMedia.js); these limits make the
-- storage server refuse anything that skips that step.
--
-- marketplace-business-media: no size limit and no type list until now.
--   50 MB matches the app's own video limit (sellerProductService.js,
--   verticalMediaValidation.js). PDF and Word stay allowed for the old
--   registration-document fallback (sellerRegistrationService.js).
-- explore-media: already limited to 50 MB; now also a type list.
-- Video (and, for explore-media, audio) use wildcards, so recorder types with codecs
-- ("video/webm;codecs=vp9", "audio/webm;codecs=opus") still pass.
--
-- Both keep application/octet-stream: a picked file the phone gives no type
-- is sent as that, and storage serves it as a download, never as a page.
-- SVG, HTML and scripts are refused.
--
-- Changes only these two buckets' settings; no files are touched.

update storage.buckets
set
  file_size_limit = 52428800,
  allowed_mime_types = array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif',
    'video/*',
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/octet-stream'
  ]
where id = 'marketplace-business-media';

update storage.buckets
set
  file_size_limit = 52428800,
  allowed_mime_types = array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif',
    'video/*',
    'audio/*',
    'application/octet-stream'
  ]
where id = 'explore-media';
