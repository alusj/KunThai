# Professional verification: questions per sector, flag and picture

Branch `claude/explore-verification`. Database change:
`20261224090000_explore_verification_sectors.sql` (run it before or together
with the release; older apps keep working).

- **Form.** Each sector asks its own questions (`verificationSectors.js`,
  `SectorQuestions.jsx`). The answers make the two profile lines; "Change these
  words" lets people write their own.
- **Every country.** The line below a leader's title comes from the country:
  its official name ("Republic of Ghana", "Kingdom of Spain") or "Government of
  …". Ministries, councils and agencies are typed or chosen from general names;
  no list belongs to one country. A test covers all countries in the app.
- **Limits.** Title 4 words / 24 letters, workplace 7 words / 40 letters.
- **Sign beside the lines.** Government: the country's real flag
  (`OfficialFlag`, from flagcdn.com, not the simplified drawings). Others: an
  optional picture, shrunk to 256 × 256 on the phone and kept in the public
  bucket `explore-verification-emblems`. One-line places (comments) show none.
- **Proof.** For the highest offices an official web page can replace a
  document. Officers see a warning, and Government still needs two officers.
- **Wrong picture.** An officer removes it in the application; the badge stays
  and the person is told why.
- Badges given before this stay as they are. A Government badge gets its flag by
  itself; a picture needs a new application or renewal.
