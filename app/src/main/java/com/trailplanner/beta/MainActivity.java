package com.trailplanner.beta;

import android.app.Activity;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Trippin' in the Trees beta: the planner page runs in a WebView served from the app's assets.
 * A small bridge adds what a web page can't do on its own:
 *  - receive routes shared from Suunto (a link or a GPX/FIT file),
 *  - fetch a route from a share link,
 *  - hand the PDF / trip file to Android's share menu.
 */
public class MainActivity extends Activity {

    private static final String HOME = "https://appassets.androidplatform.net/assets/index.html";
    private static final int PICK_FILE = 42;
    private static final int MAX_BYTES = 25 * 1024 * 1024;
    private static final String UA = "TrippinInTheTrees/2.261106 (Android; private hiking trip planner)";
    private static final Pattern TILE_PATH = Pattern.compile("^/tiles/(\\d{1,2})/(\\d{1,6})/(\\d{1,6})\\.png$");
    private static final long TILE_REFRESH_MS = 60L * 24 * 3600 * 1000; // re-check a cached tile after 60 days
    // OpenTopoMap is a volunteer-run server: never more than 2 downloads at once
    private final Semaphore tileSlots = new Semaphore(2);

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private boolean pageReady = false;
    private final List<String> pendingJs = new ArrayList<>();
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    // lookups run side by side, so a slow server can't hold up the backups
    private final ExecutorService net = Executors.newFixedThreadPool(3);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);

        final WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("appassets.androidplatform.net".equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith("/tiles/")) {
                    return tile(u.getPath());
                }
                return assets.shouldInterceptRequest(u);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("appassets.androidplatform.net".equals(u.getHost())) return false;
                // Links to other sites open in the phone's browser
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                for (String js : pendingJs) web.evaluateJavascript(js, null);
                pendingJs.clear();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("*/*"); // GPX and FIT files often have no proper type on Android
                try {
                    startActivityForResult(Intent.createChooser(pick, "Choose a file"), PICK_FILE);
                    return true;
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
            }
        });

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.loadUrl(HOME);
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == PICK_FILE) {
            if (fileCallback != null) {
                Uri[] result = null;
                if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
                fileCallback.onReceiveValue(result);
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        io.shutdownNow();
        net.shutdownNow();
        super.onDestroy();
    }

    // ---------- topo map tiles ----------
    // Tiles the map shows are fetched from OpenTopoMap as you view them and kept on the phone,
    // so areas you looked at while planning still show with no signal. No bulk area downloads.

    private WebResourceResponse tile(String path) {
        Matcher m = TILE_PATH.matcher(path);
        if (!m.matches()) return notFound();
        int z = Integer.parseInt(m.group(1));
        long x = Long.parseLong(m.group(2)), y = Long.parseLong(m.group(3));
        if (z > 17 || x >= (1L << z) || y >= (1L << z)) return notFound();
        File f = new File(getFilesDir(), "tiles/" + z + "/" + x + "/" + y + ".png");
        boolean fresh = f.exists() && System.currentTimeMillis() - f.lastModified() < TILE_REFRESH_MS;
        if (fresh) return fileResponse(f);
        byte[] data = null;
        try {
            tileSlots.acquire();
            try {
                char sub = "abc".charAt((int) ((x + y) % 3));
                HttpURLConnection c = (HttpURLConnection) new URL("https://" + sub + ".tile.opentopomap.org/" + z + "/" + x + "/" + y + ".png").openConnection();
                c.setConnectTimeout(10000);
                c.setReadTimeout(20000);
                c.setRequestProperty("User-Agent", UA);
                if (c.getResponseCode() == 200) {
                    try (InputStream in = c.getInputStream()) {
                        data = readAll(in);
                    }
                }
                c.disconnect();
            } finally {
                tileSlots.release();
            }
        } catch (Exception ignored) {
        }
        if (data != null && data.length > 0) {
            try {
                File dir = f.getParentFile();
                if (dir != null && (dir.exists() || dir.mkdirs())) {
                    File tmp = new File(dir, y + ".tmp");
                    try (FileOutputStream out = new FileOutputStream(tmp)) {
                        out.write(data);
                    }
                    if (!tmp.renameTo(f)) tmp.delete();
                }
            } catch (Exception ignored) {
            }
            return pngResponse(new ByteArrayInputStream(data));
        }
        if (f.exists()) return fileResponse(f); // offline: an old tile beats no tile
        return notFound();
    }

    private WebResourceResponse fileResponse(File f) {
        try {
            return pngResponse(new FileInputStream(f));
        } catch (Exception e) {
            return notFound();
        }
    }

    private static WebResourceResponse pngResponse(InputStream in) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "max-age=604800");
        h.put("Access-Control-Allow-Origin", "*");
        return new WebResourceResponse("image/png", null, 200, "OK", h, in);
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("image/png", null, 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }

    // ---------- incoming shares ----------

    @SuppressWarnings("deprecation")
    private void handleIntent(Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (stream != null) {
                importUri(stream);
            } else {
                String text = intent.getStringExtra(Intent.EXTRA_TEXT);
                String url = firstUrl(text);
                if (url != null) {
                    fetchUrl(url);
                } else if (text != null && text.contains("<gpx")) {
                    deliver("Shared route.gpx", text.getBytes(StandardCharsets.UTF_8));
                } else {
                    error("Nothing to import in what was shared.");
                }
            }
        } else if (Intent.ACTION_VIEW.equals(action)) {
            Uri data = intent.getData();
            if (data != null) {
                String scheme = data.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) fetchUrl(data.toString());
                else importUri(data);
            }
        }
        // Don't import the same share again if the activity is recreated
        setIntent(new Intent(Intent.ACTION_MAIN));
    }

    private void importUri(final Uri uri) {
        io.submit(() -> {
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                if (in == null) throw new IOException("can't open file");
                deliver(displayName(uri), readAll(in));
            } catch (Exception e) {
                error("Couldn't open that file: " + e.getMessage());
            }
        });
    }

    private String displayName(Uri uri) {
        String name = null;
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) {
        }
        if (name == null) name = uri.getLastPathSegment();
        return name == null ? "route.gpx" : name;
    }

    // ---------- route links ----------

    void fetchUrl(final String url) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            error("That doesn't look like a web link.");
            return;
        }
        status("Fetching route…");
        io.submit(() -> {
            try {
                Fetched first = get(url);
                if (looksLikeTrack(first.body)) {
                    deliver(nameFor(first), first.body);
                    return;
                }
                // A share page: look for a link to the GPX download on it
                String html = new String(first.body, StandardCharsets.UTF_8);
                for (String candidate : gpxLinks(html, first.finalUrl)) {
                    try {
                        Fetched f = get(candidate);
                        if (looksLikeTrack(f.body)) {
                            deliver(nameFor(f), f.body);
                            return;
                        }
                    } catch (Exception ignored) {
                    }
                }
                error("Couldn't find a route file at that link. Open it in your browser, download the GPX, then use Import route.");
            } catch (Exception e) {
                error("Couldn't fetch that link (" + e.getMessage() + "). Check your connection, or download the GPX and use Import route.");
            }
        });
    }

    private static class Fetched {
        byte[] body;
        String finalUrl;
        String disposition;
    }

    private Fetched get(String start) throws IOException {
        return get(start, "Mozilla/5.0 (Linux; Android) TrippinInTheTrees/2.261106");
    }

    private Fetched get(String start, String agent) throws IOException {
        String current = start;
        for (int hop = 0; hop < 8; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(current).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(8000); // short, so a dead network path gives way to the next address quickly
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", agent);
            c.setRequestProperty("Accept", "application/gpx+xml,application/xml,text/html,*/*");
            int code = c.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new IOException("redirect without a location");
                current = new URL(new URL(current), loc).toString();
                if (!current.startsWith("http")) throw new IOException("unsupported redirect");
                continue;
            }
            if (code >= 400) {
                c.disconnect();
                throw new IOException("HTTP " + code);
            }
            Fetched f = new Fetched();
            try (InputStream in = c.getInputStream()) {
                f.body = readAll(in);
            }
            f.finalUrl = current;
            f.disposition = c.getHeaderField("Content-Disposition");
            c.disconnect();
            return f;
        }
        throw new IOException("too many redirects");
    }

    private static boolean looksLikeTrack(byte[] b) {
        if (b == null || b.length < 12) return false;
        if (b[8] == '.' && b[9] == 'F' && b[10] == 'I' && b[11] == 'T') return true;
        String head = new String(b, 0, Math.min(b.length, 4000), StandardCharsets.UTF_8).replace("\uFEFF", "").trim();
        if (head.startsWith("<?xml") || head.startsWith("<gpx")) return head.contains("<gpx");
        return head.startsWith("{") && head.contains("\"coordinates\"");
    }

    private static List<String> gpxLinks(String html, String base) {
        List<String> out = new ArrayList<>();
        String text = html.replace("\\/", "/").replace("\\u002F", "/").replace("\\u002f", "/").replace("&amp;", "&");
        Pattern p = Pattern.compile("[\"'(]((?:https?:)?//[^\"'\\s<>()]*gpx[^\"'\\s<>()]*|/[^\"'\\s<>()]*gpx[^\"'\\s<>()]*)[\"')]",
                Pattern.CASE_INSENSITIVE);
        Matcher m = p.matcher(text);
        while (m.find() && out.size() < 6) {
            try {
                String u = new URL(new URL(base), m.group(1)).toString();
                if (u.startsWith("http") && !out.contains(u)) out.add(u);
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private static String nameFor(Fetched f) {
        String name = null;
        if (f.disposition != null) {
            Matcher m = Pattern.compile("filename\\*?=(?:UTF-8'')?\"?([^\";]+)\"?", Pattern.CASE_INSENSITIVE).matcher(f.disposition);
            if (m.find()) name = m.group(1);
        }
        if (name == null) {
            String path = Uri.parse(f.finalUrl).getLastPathSegment();
            name = (path == null || path.isEmpty()) ? "Shared route" : path;
        }
        boolean fit = f.body.length > 12 && f.body[8] == '.' && f.body[9] == 'F';
        String lower = name.toLowerCase();
        if (!lower.endsWith(".gpx") && !lower.endsWith(".fit") && !lower.endsWith(".json") && !lower.endsWith(".geojson")) {
            name = name + (fit ? ".fit" : ".gpx");
        }
        return name;
    }

    private static String firstUrl(String text) {
        if (text == null) return null;
        Matcher m = Pattern.compile("https?://\\S+").matcher(text);
        return m.find() ? m.group().replaceAll("[)\\].,;]+$", "") : null;
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            if (out.size() > MAX_BYTES) throw new IOException("file too large");
        }
        return out.toByteArray();
    }

    // ---------- talking to the page ----------

    private void deliver(String name, byte[] bytes) {
        String b64 = Base64.encodeToString(bytes, Base64.NO_WRAP);
        js("window.__nativeImport&&window.__nativeImport(" + JSONObject.quote(name) + "," + JSONObject.quote(b64) + ")");
    }

    private void status(String msg) {
        js("window.__nativeStatus&&window.__nativeStatus(" + JSONObject.quote(msg) + ")");
    }

    private void error(String msg) {
        js("window.__nativeError&&window.__nativeError(" + JSONObject.quote(msg) + ")");
    }

    private void js(final String code) {
        runOnUiThread(() -> {
            if (pageReady) web.evaluateJavascript(code, null);
            else pendingJs.add(code);
        });
    }

    // ---------- your Trippin' in the Trees server (sync) ----------

    /** Opens the server's sign-in (Cloudflare Access email code) in a full-screen window. */
    void openSignIn(String base) {
        final String root = base.replaceAll("/+$", "");
        if (!root.startsWith("https://")) { error("Use the https:// address of your server."); return; }
        final String me = root + "/api/me";
        final Dialog d = new Dialog(this, android.R.style.Theme_DeviceDefault_Light_NoActionBar);
        final WebView w = new WebView(this);
        w.getSettings().setJavaScriptEnabled(true);
        w.getSettings().setDomStorageEnabled(true);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(w, true);
        final boolean[] done = {false};
        w.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String url) {
                if (done[0] || url == null || !url.startsWith(me)) return;
                v.evaluateJavascript("document.body?document.body.innerText:''", val -> {
                    String txt = "";
                    try { txt = new JSONArray("[" + val + "]").getString(0); } catch (Exception ignored) { }
                    if (!done[0] && txt.contains("\"email\"")) {
                        done[0] = true;
                        CookieManager.getInstance().flush();
                        js("window.__serverSignedIn&&window.__serverSignedIn(" + JSONObject.quote(txt) + ")");
                        d.dismiss();
                    }
                });
            }
        });
        d.setContentView(w);
        d.setOnDismissListener(x -> w.destroy());
        d.show();
        w.loadUrl(me);
    }

    /** JSON requests to the server, sent with the sign-in cookie. "SIGNIN" means sign in again. */
    void serverRequest(final String method, final String url, final String body, final String id) {
        net.submit(() -> {
            String text = null, err = null;
            try {
                if (url == null || !url.startsWith("https://")) throw new IOException("only https");
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(10000);
                c.setReadTimeout(60000);
                c.setRequestMethod(method);
                c.setRequestProperty("Accept", "application/json");
                c.setRequestProperty("User-Agent", "TrippinInTheTrees-android/2.261106");
                String ck = CookieManager.getInstance().getCookie(url);
                if (ck != null) c.setRequestProperty("Cookie", ck);
                if (body != null && !body.isEmpty()) {
                    byte[] b = body.getBytes(StandardCharsets.UTF_8);
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    c.setFixedLengthStreamingMode(b.length);
                    try (OutputStream o = c.getOutputStream()) { o.write(b); }
                }
                int code = c.getResponseCode();
                if ((code >= 300 && code < 400) || code == 401 || code == 403) { c.disconnect(); throw new IOException("SIGNIN"); }
                InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
                byte[] data = in == null ? new byte[0] : readAll(in);
                c.disconnect();
                String s = new String(data, StandardCharsets.UTF_8);
                if (code >= 400) {
                    String m = "HTTP " + code;
                    try { m = new JSONObject(s).optString("error", m); } catch (Exception ignored) { }
                    throw new IOException(m);
                }
                if (s.trim().startsWith("<")) throw new IOException("SIGNIN"); // the sign-in page instead of data
                text = s;
            } catch (Exception e) {
                err = e.getMessage() == null ? "failed" : e.getMessage();
            }
            js("window.__nativeText&&window.__nativeText(" + JSONObject.quote(id) + "," + (text == null ? "null" : JSONObject.quote(text)) + "," + (err == null ? "null" : JSONObject.quote(err)) + ")");
        });
    }

    /** Update file waiting for the "install unknown apps" permission. */
    private File pendingApk = null;

    /** Downloads the app from the user's server (with the sign-in cookie) and opens Android's installer. */
    void installUpdate(final String url) {
        net.submit(() -> {
            try {
                if (url == null || !url.startsWith("https://")) throw new IOException("only https");
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(10000);
                c.setReadTimeout(120000);
                c.setRequestProperty("User-Agent", "TrippinInTheTrees-android/2.261106");
                String ck = CookieManager.getInstance().getCookie(url);
                if (ck != null) c.setRequestProperty("Cookie", ck);
                int code = c.getResponseCode();
                if ((code >= 300 && code < 400) || code == 401 || code == 403) { c.disconnect(); throw new IOException("Sign in to your server again, then try the update"); }
                if (code != 200) { c.disconnect(); throw new IOException("the server said HTTP " + code); }
                String type = c.getContentType();
                if (type == null || !type.startsWith("application/vnd.android.package-archive")) { c.disconnect(); throw new IOException("the server didn't send the app"); }
                File dir = new File(getCacheDir(), "updates");
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("no storage");
                File file = new File(dir, "TrippinInTheTrees-update.apk");
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                    byte[] buf = new byte[65536]; int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                c.disconnect();
                runOnUiThread(() -> startInstall(file));
            } catch (Exception e) {
                error("Couldn't download the update: " + e.getMessage());
            }
        });
    }

    void startInstall(File file) {
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            pendingApk = file;
            js("window.__nativeStatus&&window.__nativeStatus(" + JSONObject.quote("Allow Trippin' in the Trees to install the update, then come back") + ")");
            Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
            startActivity(allow);
            return;
        }
        pendingApk = null;
        Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".files", file);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pendingApk != null && pendingApk.exists() && Build.VERSION.SDK_INT >= 26 && getPackageManager().canRequestPackageInstalls()) {
            File f = pendingApk;
            startInstall(f);
        }
    }

    /** Methods the page can call as window.AndroidBridge.* */
    private class Bridge {
        @JavascriptInterface
        public void saveFile(String name, String base64, String mime) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                File dir = new File(getCacheDir(), "exports");
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("no storage");
                String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
                File file = new File(dir, safe);
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(data);
                }
                Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".files", file);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.putExtra(Intent.EXTRA_SUBJECT, safe);
                send.setClipData(ClipData.newRawUri(safe, uri));
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                final Intent chooser = Intent.createChooser(send, "Send or save " + safe);
                chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS,
                        new ComponentName[]{new ComponentName(MainActivity.this, MainActivity.class)});
                runOnUiThread(() -> startActivity(chooser));
            } catch (Exception e) {
                error("Couldn't save the file: " + e.getMessage());
            }
        }

        /** Small text lookups for the page (park detection). Only allowed hosts. */
        @JavascriptInterface
        public void fetchText(final String url, final String id) {
            net.submit(() -> {
                try {
                    String host = Uri.parse(url).getHost();
                    if (!url.startsWith("https://") || host == null || !(host.equals("overpass-api.de") || host.equals("overpass.kumi.systems") || host.equals("overpass.private.coffee") || host.equals("parks.canada.ca"))) throw new IOException("host not allowed");
                    Fetched f = get(url, UA);
                    String text = new String(f.body, StandardCharsets.UTF_8);
                    js("window.__nativeText&&window.__nativeText(" + JSONObject.quote(id) + "," + JSONObject.quote(text) + ")");
                } catch (Exception e) {
                    js("window.__nativeText&&window.__nativeText(" + JSONObject.quote(id) + ",null," + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
                }
            });
        }

        @JavascriptInterface
        public void fetchUrl(String url) {
            MainActivity.this.fetchUrl(url);
        }

        @JavascriptInterface
        public void serverSignIn(final String base) {
            runOnUiThread(() -> openSignIn(base));
        }

        @JavascriptInterface
        public void installUpdate(String url) {
            MainActivity.this.installUpdate(url);
        }

        @JavascriptInterface
        public void serverRequest(String method, String url, String body, String id) {
            MainActivity.this.serverRequest(method, url, body, id);
        }
    }
}
