package com.bytetobrain.fiscalfocus;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.Settings;
import android.provider.Telephony;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Reads the SMS inbox for bank transaction import (PRD FR-10, API §6.9).
 * Read-only: never sends, deletes, or changes messages, and never logs
 * message content. Permission checks use Capacitor's built-in
 * checkPermissions / requestPermissions with the "sms" alias.
 */
@CapacitorPlugin(
    name = "SmsInbox",
    permissions = { @Permission(alias = "sms", strings = { Manifest.permission.READ_SMS }) }
)
public class SmsInboxPlugin extends Plugin {
    private static final int MAX_LIMIT = 5000;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void readInbox(PluginCall call) {
        Long sinceMs = call.getLong("sinceMs");
        Integer limit = call.getInt("limit", MAX_LIMIT);
        if (sinceMs == null || sinceMs < 0) {
            call.reject("sinceMs is required", "INVALID_ARGUMENT");
            return;
        }
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("SMS permission not granted", "PERMISSION_DENIED");
            return;
        }
        final int max = limit == null || limit <= 0 ? MAX_LIMIT : Math.min(limit, MAX_LIMIT);

        executor.execute(() -> {
            try {
                JSArray messages = queryInbox(sinceMs, max);
                JSObject result = new JSObject();
                result.put("messages", messages);
                call.resolve(result);
            } catch (SecurityException e) {
                call.reject("SMS permission not granted", "PERMISSION_DENIED");
            } catch (Exception e) {
                call.reject("Could not read SMS", "QUERY_FAILED");
            }
        });
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open settings", "UNAVAILABLE");
        }
    }

    private JSArray queryInbox(long sinceMs, int max) {
        JSArray messages = new JSArray();
        ContentResolver resolver = getContext().getContentResolver();
        String[] projection = { Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE };
        String selection = Telephony.Sms.DATE + " >= ?";
        String[] selectionArgs = { String.valueOf(sinceMs) };
        String sortOrder = Telephony.Sms.DATE + " DESC";

        try (Cursor cursor = resolver.query(Telephony.Sms.Inbox.CONTENT_URI, projection, selection, selectionArgs, sortOrder)) {
            if (cursor == null) return messages;
            int idIndex = cursor.getColumnIndexOrThrow(Telephony.Sms._ID);
            int addressIndex = cursor.getColumnIndexOrThrow(Telephony.Sms.ADDRESS);
            int bodyIndex = cursor.getColumnIndexOrThrow(Telephony.Sms.BODY);
            int dateIndex = cursor.getColumnIndexOrThrow(Telephony.Sms.DATE);
            int count = 0;
            while (cursor.moveToNext() && count < max) {
                String address = cursor.getString(addressIndex);
                String body = cursor.getString(bodyIndex);
                if (address == null || body == null) continue;
                JSObject message = new JSObject();
                message.put("id", cursor.getString(idIndex));
                message.put("sender", address);
                message.put("body", body);
                message.put("timestamp", cursor.getLong(dateIndex));
                messages.put(message);
                count++;
            }
        }
        return messages;
    }
}
