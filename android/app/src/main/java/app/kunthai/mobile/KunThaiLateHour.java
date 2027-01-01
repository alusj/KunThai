package app.kunthai.mobile;

import java.text.ParsePosition;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * When accepting a trip from its notification comes with "It is late. Check
 * ... before you go": the hours the app's own safety card shows
 * (src/components/transport/booking/lateHourBooking.js), 19:30 to 06:30 on the
 * operator's phone, at the time of the pickup.
 */
final class KunThaiLateHour {
    private static final int EVENING = 19 * 60 + 30;
    private static final int MORNING = 6 * 60 + 30;

    private KunThaiLateHour() {}

    static boolean isLate(long time) {
        return isLate(time, TimeZone.getDefault());
    }

    static boolean isLate(long time, TimeZone zone) {
        Calendar clock = Calendar.getInstance(zone);
        clock.setTimeInMillis(time);
        int minutes = clock.get(Calendar.HOUR_OF_DAY) * 60 + clock.get(Calendar.MINUTE);
        return minutes >= EVENING || minutes < MORNING;
    }

    /** Epoch ms of the database's "2026-12-31T20:15:00+00:00"; 0 when there is none. */
    static long parse(String value) {
        if (value == null || value.length() < 19) return 0;
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US);
        // Parts of a second play no role here.
        String zone = value.substring(19).replaceFirst("^\\.\\d+", "");
        Date date = format.parse(value.substring(0, 19) + (zone.isEmpty() ? "Z" : zone), new ParsePosition(0));
        return date == null ? 0 : date.getTime();
    }
}
