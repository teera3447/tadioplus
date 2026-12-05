package com.tadiotv.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.view.View;
import android.widget.ImageView;
import android.widget.TextView;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * โหลดโลโก้ช่องแบบประหยัดหน่วยความจำสูงสุด:
 * - LruCache วัดขนาดเป็น KB (1/8 ของ Max Memory)
 * - Disk Cache ใน cacheDir/logos/ ลดการโหลดซ้ำเมื่อเปิดแอปใหม่
 * - ย่อขนาดภาพอัตโนมัติด้วย inSampleSize (ไม่เกิน 160x160 px)
 * - Retry อัตโนมัติหลังผ่านไป 5 นาทีหากโหลดพลาดชั่วคราว
 */
public class LogoLoader {

    private static final int MAX_PX = 160;
    private static final int MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024;
    private static final long FAIL_COOLDOWN_MS = 5L * 60 * 1000;

    private static LruCache<String, Bitmap> cache;
    private static ExecutorService pool;
    private static Handler main;
    private static File diskDir;
    private static final Map<String, Long> failedUntil = new ConcurrentHashMap<String, Long>();

    private static synchronized void init(Context ctx) {
        if (cache == null) {
            int maxKb = (int) (Runtime.getRuntime().maxMemory() / 1024L);
            int cacheKb = Math.max(2048, Math.min(16384, maxKb / 8));
            cache = new LruCache<String, Bitmap>(cacheKb) {
                @Override
                protected int sizeOf(String key, Bitmap value) {
                    return Math.max(1, value.getByteCount() / 1024);
                }
            };
            pool = Executors.newFixedThreadPool(3);
            main = new Handler(Looper.getMainLooper());
        }
        if (diskDir == null && ctx != null) {
            File dir = new File(ctx.getApplicationContext().getCacheDir(), "logos");
            if (dir.exists() || dir.mkdirs()) {
                diskDir = dir;
            }
        }
    }

    public static synchronized void clear() {
        if (cache != null) {
            cache.evictAll();
        }
    }

    public static void load(Context ctx, final ImageView image, final TextView fallback, final String url) {
        init(ctx);
        if (url == null || url.length() == 0) {
            showFallback(image, fallback);
            return;
        }
        Bitmap hit = cache.get(url);
        if (hit != null && !hit.isRecycled()) {
            image.setImageBitmap(hit);
            image.setVisibility(View.VISIBLE);
            fallback.setVisibility(View.GONE);
            return;
        }
        Long blockedUntil = failedUntil.get(url);
        if (blockedUntil != null && System.currentTimeMillis() < blockedUntil) {
            showFallback(image, fallback);
            return;
        }

        showFallback(image, fallback);
        image.setTag(url);
        pool.execute(new Runnable() {
            @Override
            public void run() {
                final Bitmap bmp = loadFromDiskOrNetwork(url);
                if (bmp == null) {
                    failedUntil.put(url, System.currentTimeMillis() + FAIL_COOLDOWN_MS);
                    return;
                }
                failedUntil.remove(url);
                cache.put(url, bmp);
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        if (url.equals(image.getTag())) {
                            image.setImageBitmap(bmp);
                            image.setVisibility(View.VISIBLE);
                            fallback.setVisibility(View.GONE);
                        }
                    }
                });
            }
        });
    }

    private static void showFallback(ImageView image, TextView fallback) {
        image.setImageDrawable(null);
        image.setTag(null);
        image.setVisibility(View.GONE);
        fallback.setVisibility(View.VISIBLE);
    }

    private static File diskFileFor(String url) {
        if (diskDir == null) {
            return null;
        }
        return new File(diskDir, Integer.toHexString(url.hashCode()) + ".img");
    }

    private static Bitmap loadFromDiskOrNetwork(String url) {
        File disk = diskFileFor(url);
        if (disk != null && disk.exists() && disk.length() > 0) {
            Bitmap fromDisk = decodeSampledFile(disk.getAbsolutePath());
            if (fromDisk != null) {
                return fromDisk;
            }
            disk.delete();
        }
        byte[] bytes = fetchBytes(url);
        if (bytes == null || bytes.length == 0) {
            return null;
        }
        Bitmap bmp = decodeSampledBytes(bytes);
        if (bmp != null && disk != null) {
            saveToDisk(disk, bytes);
        }
        return bmp;
    }

    private static void saveToDisk(File dest, byte[] data) {
        FileOutputStream out = null;
        try {
            out = new FileOutputStream(dest);
            out.write(data);
            out.flush();
        } catch (Throwable ignored) {
        } finally {
            try {
                if (out != null) out.close();
            } catch (Throwable ignored) {
            }
        }
    }

    private static Bitmap decodeSampledFile(String path) {
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(path, opts);
            opts.inSampleSize = calcSampleSize(opts.outWidth, opts.outHeight);
            opts.inJustDecodeBounds = false;
            opts.inPreferredConfig = Bitmap.Config.RGB_565;
            return BitmapFactory.decodeFile(path, opts);
        } catch (Throwable t) {
            return null;
        }
    }

    private static Bitmap decodeSampledBytes(byte[] data) {
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, opts);
            opts.inSampleSize = calcSampleSize(opts.outWidth, opts.outHeight);
            opts.inJustDecodeBounds = false;
            return BitmapFactory.decodeByteArray(data, 0, data.length, opts);
        } catch (Throwable t) {
            return null;
        }
    }

    private static int calcSampleSize(int w, int h) {
        int sample = 1;
        while ((w / sample) > MAX_PX * 2 || (h / sample) > MAX_PX * 2) {
            sample *= 2;
        }
        return sample;
    }

    private static byte[] fetchBytes(String startUrl) {
        String currentUrl = startUrl;
        for (int redirects = 0; redirects < 4; redirects++) {
            HttpURLConnection conn = null;
            InputStream in = null;
            try {
                conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(10000);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) TadioTV/2.5");
                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.length() == 0) {
                        return null;
                    }
                    currentUrl = new URL(new URL(currentUrl), loc).toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    return null;
                }
                in = conn.getInputStream();
                ByteArrayOutputStream bos = new ByteArrayOutputStream(8192);
                byte[] buf = new byte[8192];
                int n;
                int total = 0;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > MAX_DOWNLOAD_BYTES) {
                        return null;
                    }
                    bos.write(buf, 0, n);
                }
                return bos.toByteArray();
            } catch (Throwable t) {
                return null;
            } finally {
                try {
                    if (in != null) in.close();
                } catch (Throwable ignored) {
                }
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }
        return null;
    }
}
