package com.rafiqbuilders.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Collections;
import java.util.UUID;

/** Shows the Rafiq Builders web app full screen and adds what a WebView lacks: file picking, saving and printing. */
public class MainActivity extends Activity {
    private static final String HOST = "devlopersoftware9-dev.github.io";
    private static final String PATH = "/Rafiq-Builders/";
    private static final String HOME = "https://" + HOST + PATH;
    private static final int PICK = 1, SAVE_AS = 2;

    private WebView web;
    private View offline;
    private TextView message;
    private String shim;
    private boolean failed;
    private ValueCallback<Uri[]> picking;
    private Uri photo;
    private File photoFile;
    private File saving; // the file waiting for the "save as" screen (Android 9 and older)
    private String savingMime;
    private WebView printer; // keeps a report alive while the print screen uses it

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        clearShared();
        shim = asset("shim.js");

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.brand));
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.page));
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        offline = offlineView();
        offline.setVisibility(View.GONE);
        root.addView(offline, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, in) -> {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "RBNative");
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT))
            WebViewCompat.addDocumentStartJavaScript(web, shim, Collections.singleton("https://" + HOST));
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Chrome());

        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }

    private static boolean ours(Uri u) {
        return "https".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith(PATH);
    }

    private void external(Uri u) {
        String s = u.getScheme();
        if (!"https".equals(s) && !"http".equals(s) && !"mailto".equals(s) && !"tel".equals(s)) return;
        start(new Intent(Intent.ACTION_VIEW, u));
    }

    private void start(Intent i) {
        try { startActivity(i); } catch (ActivityNotFoundException e) { toast("No app on this phone can open this."); }
    }

    private void toast(String t) { Toast.makeText(this, t, Toast.LENGTH_LONG).show(); }

    // ---------- pages ----------
    private class Pages extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (!r.isForMainFrame() || ours(r.getUrl())) return false;
            external(r.getUrl());
            return true;
        }

        @Override
        public void onPageStarted(WebView v, String url, Bitmap icon) {
            failed = false;
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) v.evaluateJavascript(shim, null);
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) { failed = true; offline.setVisibility(View.VISIBLE); }
        }

        /** Android stopped the page, usually because the phone was short of memory. Without this the whole app closes. */
        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            ((ViewGroup) v.getParent()).removeView(v);
            v.destroy();
            web = null;
            message.setText("The page was stopped because the phone was short of memory.");
            offline.setVisibility(View.VISIBLE);
            return true;
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            if (!failed) offline.setVisibility(View.GONE);
        }
    }

    private View offlineView() {
        int p = Math.round(24 * getResources().getDisplayMetrics().density);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setPadding(p, p, p, p);
        l.setBackgroundColor(getColor(R.color.page));
        l.setClickable(true);
        TextView t = message = new TextView(this);
        t.setText("No internet connection.\nCheck your Wi-Fi or mobile data, then try again.");
        t.setTextSize(17);
        t.setGravity(Gravity.CENTER);
        t.setTextColor(getColor(R.color.ink));
        l.addView(t);
        Button b = new Button(this);
        b.setText("Try again");
        b.setOnClickListener(v -> { if (web == null) recreate(); else if (web.getUrl() == null) web.loadUrl(HOME); else web.reload(); });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
        lp.topMargin = p;
        l.addView(b, lp);
        return l;
    }

    // ---------- messages and file picking ----------
    private class Chrome extends WebChromeClient {
        @Override
        public boolean onJsAlert(WebView v, String url, String text, JsResult r) {
            new AlertDialog.Builder(MainActivity.this).setMessage(text)
                    .setPositiveButton("OK", (d, w) -> r.confirm()).setOnCancelListener(d -> r.cancel()).show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView v, String url, String text, JsResult r) {
            new AlertDialog.Builder(MainActivity.this).setMessage(text)
                    .setPositiveButton("OK", (d, w) -> r.confirm()).setNegativeButton("Cancel", (d, w) -> r.cancel())
                    .setOnCancelListener(d -> r.cancel()).show();
            return true;
        }

        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (picking != null) picking.onReceiveValue(null);
            picking = cb;
            photo = null;
            boolean image = params.getAcceptTypes().length > 0;
            for (String t : params.getAcceptTypes()) image &= t.startsWith("image/");

            // Phones often do not know the type of .xls or .json files, so everything is offered unless a picture is wanted.
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(image ? "image/*" : "*/*");
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            Intent chooser = Intent.createChooser(pick, image ? "Choose a picture" : "Choose a file");
            if (image) {
                photoFile = new File(shared(), "photo-" + System.currentTimeMillis() + ".jpg");
                photo = share(photoFile);
                Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, photo);
                cam.setClipData(ClipData.newRawUri(null, photo));
                cam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (cam.resolveActivity(getPackageManager()) != null)
                    chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{cam});
            }
            try {
                startActivityForResult(chooser, PICK);
            } catch (ActivityNotFoundException e) {
                picking = null;
                toast("No app on this phone can choose files.");
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == PICK && picking != null) {
            Uri[] got = null;
            if (result == RESULT_OK) {
                ClipData c = data == null ? null : data.getClipData();
                if (c != null && c.getItemCount() > 0) {
                    got = new Uri[c.getItemCount()];
                    for (int i = 0; i < got.length; i++) got[i] = c.getItemAt(i).getUri();
                } else if (data != null && data.getData() != null) got = new Uri[]{data.getData()};
                else if (photo != null && photoFile.length() > 0) got = new Uri[]{photo};
            }
            picking.onReceiveValue(got);
            picking = null;
        } else if (code == SAVE_AS && saving != null) {
            File f = saving;
            saving = null;
            if (result != RESULT_OK || data == null || data.getData() == null) return;
            try {
                copy(f, data.getData());
                saved(f.getName(), data.getData(), savingMime);
            } catch (IOException e) { toast("The file could not be saved."); }
        }
    }

    // ---------- files made by the page ----------
    private File shared() {
        File d = new File(getCacheDir(), "shared");
        d.mkdirs();
        return d;
    }

    private void clearShared() {
        File[] old = shared().listFiles();
        if (old != null) for (File f : old) f.delete();
    }

    private Uri share(File f) { return FileProvider.getUriForFile(this, "com.rafiqbuilders.app.files", f); }

    private void copy(File from, Uri to) throws IOException {
        try (OutputStream o = getContentResolver().openOutputStream(to)) {
            if (o == null) throw new IOException();
            Files.copy(from.toPath(), o);
        }
    }

    private static String mimeOf(String name, String given) {
        int dot = name.lastIndexOf('.');
        String m = dot < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(java.util.Locale.ROOT));
        return m != null ? m : given.isEmpty() ? "application/octet-stream" : given;
    }

    /** Called off the main thread. Android 10 and later: straight into Downloads. Older: the user picks the place. */
    private void save(File f, String mime) {
        if (Build.VERSION.SDK_INT < 29) {
            runOnUiThread(() -> {
                saving = f;
                savingMime = mime;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(mime).putExtra(Intent.EXTRA_TITLE, f.getName()), SAVE_AS);
                } catch (ActivityNotFoundException e) { toast("The file could not be saved."); }
            });
            return;
        }
        Uri u = null;
        try {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, f.getName());
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (u == null) throw new IOException();
            copy(f, u);
            v.clear();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(u, v, null, null);
            Uri done = u;
            runOnUiThread(() -> saved(f.getName(), done, mime));
        } catch (Exception e) {
            if (u != null) getContentResolver().delete(u, null, null);
            runOnUiThread(() -> toast("The file could not be saved."));
        }
    }

    private void saved(String name, Uri u, String mime) {
        if (isFinishing()) return;
        new AlertDialog.Builder(this).setTitle("File saved")
                .setMessage(Build.VERSION.SDK_INT < 29 ? name : name + "\n\nIt is in the Downloads folder of this phone.")
                .setPositiveButton("Open", (d, w) -> start(new Intent(Intent.ACTION_VIEW).setDataAndType(u, mime)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)))
                .setNeutralButton("Share", (d, w) -> {
                    Intent i = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, u)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    i.setClipData(ClipData.newRawUri(null, u));
                    start(Intent.createChooser(i, name));
                })
                .setNegativeButton("Close", null).show();
    }

    // ---------- printing ----------
    private void print(String name, PrintDocumentAdapter a, PrintAttributes.MediaSize size, boolean margins) {
        PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
        try {
            pm.print(name.isEmpty() ? "Rafiq Builders" : name, a, new PrintAttributes.Builder().setMediaSize(size)
                    .setMinMargins(margins ? new PrintAttributes.Margins(390, 390, 390, 390) : PrintAttributes.Margins.NO_MARGINS).build());
        } catch (RuntimeException e) { toast("This phone cannot open the print screen."); }
    }

    private static PrintAttributes.MediaSize a4(boolean wide) {
        return wide ? PrintAttributes.MediaSize.ISO_A4.asLandscape() : PrintAttributes.MediaSize.ISO_A4;
    }

    private void printHtml(String name, String html, boolean wide) {
        printer = new WebView(this); // no bridge and no scripts here: it only lays out the report
        printer.setWebViewClient(new WebViewClient() {
            private boolean done;
            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                v.destroy();
                toast("The report could not be prepared for printing.");
                return true;
            }
            @Override
            public void onPageFinished(WebView v, String url) {
                if (done) return;
                done = true;
                print(name, v.createPrintDocumentAdapter(name), a4(wide), false);
            }
        });
        printer.loadDataWithBaseURL(HOME, html, "text/html", "UTF-8", null);
    }

    private void printPdf(String name, File f) {
        int pages, wMils, hMils;
        try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY); PdfRenderer r = new PdfRenderer(fd)) {
            pages = r.getPageCount();
            try (PdfRenderer.Page p = r.openPage(0)) {
                wMils = Math.round(p.getWidth() * 1000f / 72);
                hMils = Math.round(p.getHeight() * 1000f / 72);
            }
        } catch (Exception e) { toast("This PDF could not be printed."); return; }
        print(name, new PdfAdapter(name, f, pages), sizeOf(wMils, hMils), false);
    }

    /** The paper the PDF was made for, so that it is not scaled. */
    private static PrintAttributes.MediaSize sizeOf(int w, int h) {
        PrintAttributes.MediaSize[] known = {PrintAttributes.MediaSize.ISO_A4, PrintAttributes.MediaSize.NA_LETTER, PrintAttributes.MediaSize.NA_LEGAL};
        for (PrintAttributes.MediaSize k : known) {
            if (Math.abs(k.getWidthMils() - w) < 40 && Math.abs(k.getHeightMils() - h) < 40) return k;
            if (Math.abs(k.getHeightMils() - w) < 40 && Math.abs(k.getWidthMils() - h) < 40) return k.asLandscape();
        }
        return new PrintAttributes.MediaSize("page_" + w + "x" + h, "Same size as the PDF", w, h);
    }

    private static class PdfAdapter extends PrintDocumentAdapter {
        private final String name;
        private final File file;
        private final int pages;

        PdfAdapter(String name, File file, int pages) { this.name = name; this.file = file; this.pages = pages; }

        @Override
        public void onLayout(PrintAttributes o, PrintAttributes n, CancellationSignal c, LayoutResultCallback cb, Bundle b) {
            if (c.isCanceled()) { cb.onLayoutCancelled(); return; }
            cb.onLayoutFinished(new PrintDocumentInfo.Builder(name + ".pdf")
                    .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(pages).build(), !n.equals(o));
        }

        @Override
        public void onWrite(PageRange[] r, ParcelFileDescriptor out, CancellationSignal c, WriteResultCallback cb) {
            try (OutputStream o = new FileOutputStream(out.getFileDescriptor())) {
                Files.copy(file.toPath(), o);
                cb.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
            } catch (IOException e) { cb.onWriteFailed(e.getMessage()); }
        }
    }

    // ---------- called by shim.js, on a background thread ----------
    private class Bridge {
        private File part(String id) { return new File(shared(), UUID.fromString(id) + ".part"); }

        @JavascriptInterface
        public String begin() { return UUID.randomUUID().toString(); }

        @JavascriptInterface
        public boolean chunk(String id, String b64) {
            try (FileOutputStream o = new FileOutputStream(part(id), true)) {
                o.write(Base64.decode(b64, Base64.DEFAULT));
                return true;
            } catch (IOException e) { return false; }
        }

        @JavascriptInterface
        public void fail(String id) {
            part(id).delete();
            runOnUiThread(() -> toast("The file could not be prepared."));
        }

        @JavascriptInterface
        public void end(String id, String name, String mime, String then) {
            File p = part(id);
            String clean = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "-").trim();
            if (clean.isEmpty() || clean.startsWith(".")) clean = "file" + clean;
            String title = clean;
            try {
                if (!p.exists()) p.createNewFile();
                if (then.startsWith("html")) {
                    String html = new String(Files.readAllBytes(p.toPath()), StandardCharsets.UTF_8);
                    p.delete();
                    runOnUiThread(() -> printHtml(title, html, then.equals("html-wide")));
                } else if (then.equals("print")) {
                    runOnUiThread(() -> printPdf(title, p));
                } else {
                    File f = new File(shared(), clean);
                    Files.move(p.toPath(), f.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                    save(f, mimeOf(clean, mime));
                }
            } catch (IOException e) { fail(id); }
        }

        @JavascriptInterface
        public void printPage(String name, boolean wide) {
            runOnUiThread(() -> {
                if (web != null) print(name, web.createPrintDocumentAdapter(name), a4(wide), true);
            });
        }

        @JavascriptInterface
        public void external(String url) { runOnUiThread(() -> MainActivity.this.external(Uri.parse(url))); }
    }

    private String asset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
            return o.toString("UTF-8");
        } catch (IOException e) { throw new IllegalStateException(e); }
    }
}
