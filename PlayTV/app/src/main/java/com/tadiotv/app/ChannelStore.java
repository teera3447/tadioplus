package com.tadiotv.app;

import android.content.Context;
import android.content.SharedPreferences;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

/**
 * โหลด/แคชเพลย์ลิสต์ช่อง และผังรายการ EPG
 * - รองรับ ETag (If-None-Match) ลดการดาวน์โหลดซ้ำเมื่อข้อมูลยังไม่เปลี่ยน
 * - เขียนลงไฟล์ชั่วคราวก่อนย้ายทับแบบปลอดภัย ไม่ลบไฟล์เก่าทิ้งก่อนโหลดสำเร็จ
 */
public class ChannelStore {

    public static final String PLAYLIST_URL =
            "https://raw.githubusercontent.com/teera3447/tadioplus/refs/heads/main/tadio1.m3u";
    public static final String RADIO_URL =
            "https://raw.githubusercontent.com/teera3447/tadioplus/refs/heads/main/tadio_radio1.m3u";
    public static final String EPG_URL = "https://iptv36.vercel.app/epg.xml";

    private static final String PREF = "tadio_store";
    private static final String KEY_PLAYLIST_TIME = "playlist_time";
    private static final String KEY_EPG_TIME = "epg_time";

    public static File playlistFile(Context c) {
        return new File(c.getFilesDir(), "tadio1.m3u");
    }

    public static File radioFile(Context c) {
        return new File(c.getFilesDir(), "tadio_radio1.m3u");
    }

    public static File epgFile(Context c) {
        return new File(c.getFilesDir(), "epg.xml");
    }

    public static long lastPlaylistTime(Context c) {
        return prefs(c).getLong(KEY_PLAYLIST_TIME, 0);
    }

    public static long lastEpgTime(Context c) {
        return prefs(c).getLong(KEY_EPG_TIME, 0);
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    public static boolean downloadTo(String url, File dest) {
        return downloadTo(null, url, dest);
    }

    /** ดาวน์โหลดไฟล์ (รองรับ gzip, Redirect ข้ามโปรโตคอล และ ETag) */
    public static boolean downloadTo(Context ctx, String startUrl, File dest) {
        String currentUrl = startUrl;
        String etagKey = "etag_" + dest.getName();
        String savedEtag = (ctx != null && dest.exists()) ? prefs(ctx).getString(etagKey, null) : null;

        for (int redirects = 0; redirects < 4; redirects++) {
            HttpURLConnection conn = null;
            InputStream in = null;
            OutputStream out = null;
            File tmp = new File(dest.getAbsolutePath() + ".tmp");
            try {
                conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) TadioTV/2.5");
                conn.setRequestProperty("Accept-Encoding", "gzip");
                if (savedEtag != null && savedEtag.length() > 0) {
                    conn.setRequestProperty("If-None-Match", savedEtag);
                }
                conn.setInstanceFollowRedirects(false);

                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_NOT_MODIFIED) {
                    return true;
                }
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.length() == 0) {
                        return false;
                    }
                    currentUrl = new URL(new URL(currentUrl), loc).toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    return false;
                }

                String newEtag = conn.getHeaderField("ETag");
                in = conn.getInputStream();
                String enc = conn.getContentEncoding();
                if (enc != null && enc.toLowerCase().contains("gzip")) {
                    in = new GZIPInputStream(in);
                }
                out = new FileOutputStream(tmp);
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                }
                out.flush();
                out.close();
                out = null;
                in.close();
                in = null;

                if (tmp.length() < 64) {
                    tmp.delete();
                    return false;
                }
                if (!replaceFile(tmp, dest)) {
                    tmp.delete();
                    return false;
                }
                if (ctx != null && newEtag != null && newEtag.length() > 0) {
                    prefs(ctx).edit().putString(etagKey, newEtag).apply();
                }
                return true;
            } catch (Throwable t) {
                if (tmp.exists()) {
                    tmp.delete();
                }
                return false;
            } finally {
                close(out);
                close(in);
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }
        return false;
    }

    private static boolean replaceFile(File src, File dest) {
        if (src.renameTo(dest)) {
            return true;
        }
        if (dest.exists() && dest.delete() && src.renameTo(dest)) {
            return true;
        }
        InputStream in = null;
        OutputStream out = null;
        try {
            in = new FileInputStream(src);
            out = new FileOutputStream(dest);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
            out.flush();
            return true;
        } catch (Throwable t) {
            return false;
        } finally {
            close(out);
            close(in);
            src.delete();
        }
    }

    private static void close(java.io.Closeable c) {
        try {
            if (c != null) {
                c.close();
            }
        } catch (Throwable ignored) {
        }
    }

    private static void copyAsset(Context c, String assetName, File dest) {
        InputStream in = null;
        OutputStream out = null;
        try {
            in = c.getAssets().open(assetName);
            out = new FileOutputStream(dest);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
            out.flush();
        } catch (Throwable ignored) {
        } finally {
            close(out);
            close(in);
        }
    }

    public static List<Channel> loadChannels(Context c, boolean force) {
        File f = playlistFile(c);
        if (force || !f.exists()) {
            if (downloadTo(c, PLAYLIST_URL, f)) {
                prefs(c).edit().putLong(KEY_PLAYLIST_TIME, System.currentTimeMillis()).apply();
            }
        }
        if (!f.exists()) {
            copyAsset(c, "tadio1.m3u", f);
        }
        InputStream in = null;
        try {
            in = new FileInputStream(f);
            return M3uParser.parse(in);
        } catch (Throwable t) {
            return new ArrayList<Channel>();
        } finally {
            close(in);
        }
    }

    public static boolean refreshRadio(Context c) {
        return downloadTo(c, RADIO_URL, radioFile(c));
    }

    public static List<Channel> loadRadio(Context c, boolean force) {
        File f = radioFile(c);
        if (force || !f.exists()) {
            downloadTo(c, RADIO_URL, f);
        }
        if (!f.exists()) {
            copyAsset(c, "tadio_radio1.m3u", f);
        }
        InputStream in = null;
        try {
            in = new FileInputStream(f);
            return M3uParser.parse(in);
        } catch (Throwable t) {
            return new ArrayList<Channel>();
        } finally {
            close(in);
        }
    }

    public static Map<String, List<EpgProgram>> loadEpg(Context c, boolean force) {
        File f = epgFile(c);
        if (force || !f.exists()) {
            if (downloadTo(c, EPG_URL, f)) {
                prefs(c).edit().putLong(KEY_EPG_TIME, System.currentTimeMillis()).apply();
            }
        }
        if (!f.exists()) {
            copyAsset(c, "epg_fallback.xml", f);
        }
        InputStream in = null;
        try {
            in = new FileInputStream(f);
            long now = System.currentTimeMillis();
            return EpgParser.parse(in, now - 6L * 3600 * 1000, now + 48L * 3600 * 1000);
        } catch (Throwable t) {
            return new HashMap<String, List<EpgProgram>>();
        } finally {
            close(in);
        }
    }

    public static boolean refreshAll(Context c) {
        boolean ok = downloadTo(c, PLAYLIST_URL, playlistFile(c));
        if (ok) {
            prefs(c).edit().putLong(KEY_PLAYLIST_TIME, System.currentTimeMillis()).apply();
        }
        boolean ok2 = downloadTo(c, EPG_URL, epgFile(c));
        if (ok2) {
            prefs(c).edit().putLong(KEY_EPG_TIME, System.currentTimeMillis()).apply();
        }
        boolean ok3 = downloadTo(c, RADIO_URL, radioFile(c));
        return ok || ok2 || ok3;
    }
}
