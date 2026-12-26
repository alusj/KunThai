package app.kunthai.mobile;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract.CommonDataKinds.Email;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.provider.Settings;
import android.telephony.TelephonyManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * "Import contacts" in Explore > Connections: reads the names, phone numbers
 * and email addresses in the address book, after Android has asked the person.
 * Nothing is changed or kept here; the web app sends only the numbers and
 * emails on to find accounts (src/Backend/services/explore/contactsService.js).
 */
@CapacitorPlugin(
    name = "KunThaiContacts",
    permissions = { @Permission(alias = "contacts", strings = { Manifest.permission.READ_CONTACTS }) }
)
public class KunThaiContactsPlugin extends Plugin {
    private static final class Entry {
        String name = "";
        final JSArray phones = new JSArray();
        final JSArray emails = new JSArray();
    }

    // "prompt": not asked yet, or refused once and Android can still ask again.
    private String access() {
        PermissionState state = getPermissionState("contacts");
        return state == PermissionState.GRANTED ? "granted" : state == PermissionState.DENIED ? "denied" : "prompt";
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("access", access());
        call.resolve(result);
    }

    @PluginMethod
    public void read(PluginCall call) {
        if (getPermissionState("contacts") == PermissionState.GRANTED) {
            answer(call);
        } else {
            // Once refused for good, Android answers "denied" without asking.
            requestPermissionForAlias("contacts", call, "contactsAnswered");
        }
    }

    @PermissionCallback
    private void contactsAnswered(PluginCall call) {
        if (getPermissionState("contacts") == PermissionState.GRANTED) {
            answer(call);
            return;
        }
        JSObject result = new JSObject();
        result.put("access", access());
        result.put("contacts", new JSArray());
        call.resolve(result);
    }

    private void answer(PluginCall call) {
        // A big address book takes a moment: never on the bridge's own thread.
        new Thread(() -> {
            try {
                Map<Long, Entry> entries = new LinkedHashMap<>();
                collect(entries, Phone.CONTENT_URI, Phone.CONTACT_ID, Phone.DISPLAY_NAME_PRIMARY, Phone.NUMBER, true);
                collect(entries, Email.CONTENT_URI, Email.CONTACT_ID, Email.DISPLAY_NAME_PRIMARY, Email.ADDRESS, false);
                JSArray contacts = new JSArray();
                for (Entry entry : entries.values()) {
                    JSObject contact = new JSObject();
                    contact.put("name", entry.name);
                    contact.put("phones", entry.phones);
                    contact.put("emails", entry.emails);
                    contacts.put(contact);
                }
                JSObject result = new JSObject();
                result.put("access", "granted");
                result.put("contacts", contacts);
                result.put("simCountry", simCountry());
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Your contacts could not be read.", "CONTACTS_FAILED", error);
            }
        }, "kunthai-contacts").start();
    }

    private void collect(Map<Long, Entry> entries, Uri uri, String idColumn, String nameColumn, String valueColumn, boolean phone) {
        String[] columns = { idColumn, nameColumn, valueColumn };
        try (Cursor cursor = getContext().getContentResolver().query(uri, columns, null, null, null)) {
            if (cursor == null) return;
            while (cursor.moveToNext()) {
                String value = cursor.getString(2);
                if (value == null || value.trim().isEmpty()) continue;
                long id = cursor.getLong(0);
                Entry entry = entries.get(id);
                if (entry == null) {
                    entry = new Entry();
                    entries.put(id, entry);
                }
                String name = cursor.getString(1);
                // Android fills a missing name with the number or email itself.
                if (entry.name.isEmpty() && name != null && !name.equals(value)) entry.name = name;
                (phone ? entry.phones : entry.emails).put(value);
            }
        }
    }

    // The country local numbers (without a code) belong to.
    private String simCountry() {
        TelephonyManager phone = (TelephonyManager) getContext().getSystemService(Context.TELEPHONY_SERVICE);
        String country = phone == null ? "" : phone.getSimCountryIso();
        return country == null ? "" : country;
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getContext().getPackageName(), null)
        );
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }
}
