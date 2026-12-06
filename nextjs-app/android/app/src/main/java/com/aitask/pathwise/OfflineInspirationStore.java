package com.aitask.pathwise;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

final class OfflineInspirationStore extends SQLiteOpenHelper {
    record Fragment(String id, String content, boolean synced) {}

    OfflineInspirationStore(Context context) {
        super(context, "offline_inspirations.sqlite", null, 1);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE fragments (id TEXT PRIMARY KEY, content TEXT NOT NULL, " +
            "created_at INTEGER NOT NULL, synced INTEGER NOT NULL DEFAULT 0)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Unsupported inspiration database migration");
    }

    void save(String content) {
        ContentValues row = new ContentValues();
        row.put("id", UUID.randomUUID().toString());
        row.put("content", content);
        row.put("created_at", System.currentTimeMillis());
        getWritableDatabase().insertOrThrow("fragments", null, row);
    }

    List<Fragment> read(boolean pendingOnly) {
        List<Fragment> fragments = new ArrayList<>();
        String where = pendingOnly ? "synced = 0" : null;
        String order = pendingOnly ? "created_at, rowid" : "created_at DESC, rowid DESC";
        try (Cursor rows = getReadableDatabase().query(
            "fragments", new String[] { "id", "content", "synced" }, where, null, null, null, order
        )) {
            while (rows.moveToNext()) {
                fragments.add(new Fragment(rows.getString(0), rows.getString(1), rows.getInt(2) == 1));
            }
        }
        return fragments;
    }

    void markSynced(String id) {
        ContentValues update = new ContentValues();
        update.put("synced", 1);
        getWritableDatabase().update("fragments", update, "id = ?", new String[] { id });
    }
}
