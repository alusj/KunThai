package app.kunthai.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.TimeZone;

/** The same hours as src/components/transport/booking/lateHourBooking.js. */
public class KunThaiLateHourTest {
    private static final TimeZone FREETOWN = TimeZone.getTimeZone("Africa/Freetown");

    private static boolean lateAt(String time) {
        return KunThaiLateHour.isLate(KunThaiLateHour.parse("2026-12-31T" + time + ":00+00:00"), FREETOWN);
    }

    @Test
    public void warnsFromHalfPastSevenToHalfPastSix() {
        for (String time : new String[] { "19:30", "20:00", "23:59", "00:00", "05:30", "06:29" }) assertTrue(time, lateAt(time));
        for (String time : new String[] { "06:30", "12:00", "19:29" }) assertFalse(time, lateAt(time));
    }

    @Test
    public void readsTheDatabasesTimes() {
        assertEquals(1767225600000L, KunThaiLateHour.parse("2026-01-01T00:00:00+00:00"));
        assertEquals(1767225600000L, KunThaiLateHour.parse("2026-01-01T01:00:00.123456+01:00"));
        assertEquals(1767225600000L, KunThaiLateHour.parse("2026-01-01T00:00:00Z"));
        for (String nothing : new String[] { null, "", "null", "tomorrow at eight o'clock" }) assertEquals(0L, KunThaiLateHour.parse(nothing));
    }
}
