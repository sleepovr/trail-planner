package com.trailplanner.beta;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;

/**
 * Trip reminders: a notification at 9 am two days before a trip starts ("weigh the fuel canisters, check the food bags").
 * The page hands over the list of trips with start dates; alarms are set again after a restart of the phone.
 */
public class Reminders extends BroadcastReceiver {
    static final String FIRE = "com.trailplanner.beta.TRIP_REMINDER";
    static final String OPEN = "com.trailplanner.beta.OPEN_TRIP";
    private static final String PREFS = "reminders", CHANNEL = "trips";

    /** list: JSON array of {id, name, start: "YYYY-MM-DD"} */
    static void set(Context c, String list) {
        SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        cancelAll(c, p.getString("list", "[]"));
        p.edit().putString("list", list == null ? "[]" : list).apply();
        schedule(c, list);
    }

    private static PendingIntent pi(Context c, String id, String name, String start) {
        Intent i = new Intent(c, Reminders.class).setAction(FIRE).putExtra("id", id).putExtra("name", name).putExtra("start", start);
        return PendingIntent.getBroadcast(c, id.hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static void cancelAll(Context c, String list) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        try {
            JSONArray a = new JSONArray(list);
            for (int k = 0; k < a.length(); k++) {
                JSONObject o = a.getJSONObject(k);
                am.cancel(pi(c, o.optString("id"), o.optString("name"), o.optString("start")));
            }
        } catch (Exception ignored) { }
    }

    private static void schedule(Context c, String list) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        try {
            JSONArray a = new JSONArray(list);
            for (int k = 0; k < a.length() && k < 50; k++) {
                JSONObject o = a.getJSONObject(k);
                String id = o.optString("id"), name = o.optString("name"), start = o.optString("start");
                if (id.isEmpty() || !start.matches("\\d{4}-\\d{2}-\\d{2}")) continue;
                Calendar t = Calendar.getInstance();
                t.set(Integer.parseInt(start.substring(0, 4)), Integer.parseInt(start.substring(5, 7)) - 1, Integer.parseInt(start.substring(8, 10)), 9, 0, 0);
                t.set(Calendar.MILLISECOND, 0);
                t.add(Calendar.DAY_OF_MONTH, -2);
                if (t.getTimeInMillis() <= System.currentTimeMillis()) continue;   // too late for this one
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t.getTimeInMillis(), pi(c, id, name, start));
            }
        } catch (Exception ignored) { }
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            schedule(c, c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("list", "[]"));
            return;
        }
        if (!FIRE.equals(action)) return;
        String id = intent.getStringExtra("id"), name = intent.getStringExtra("name");
        if (id == null) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Trip reminders", NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(c, MainActivity.class).setAction(OPEN).putExtra("trip", id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(c, id.hashCode(), open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String title = (name == null || name.isEmpty() ? "Your trip" : name) + " starts in 2 days";
        String text = "Weigh the fuel canisters and check the food bags. Tap Start trip on the Plan tab when you head out.";
        Notification n = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setContentIntent(tap)
                .setAutoCancel(true)
                .build();
        try { nm.notify(id.hashCode(), n); } catch (SecurityException ignored) { }   // notifications turned off
    }
}
