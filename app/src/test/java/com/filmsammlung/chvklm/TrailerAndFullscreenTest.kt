package com.filmsammlung.chvklm

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TrailerAndFullscreenTest {

  @Test
  fun manifestDeclaresNoCameraPermission() {
    val manifestFile = listOf(
      File("src/main/AndroidManifest.xml"),
      File("app/src/main/AndroidManifest.xml")
    ).first { it.exists() }
    val text = manifestFile.readText(Charsets.UTF_8)
    assertFalse(
      "AndroidManifest.xml must not declare android.permission.CAMERA",
      text.contains("android.permission.CAMERA")
    )
  }

  @Test
  fun bundledAssetsContainWasmAndFullscreenTrailerIframeAttributes() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val wasmSize = context.assets.open("js/vendor/zxing_reader.wasm").use { it.readBytes().size }
    assertTrue("zxing_reader.wasm should be bundled (> 500 KB), was $wasmSize", wasmSize > 500_000)

    val appJs = context.assets.open("js/app.js").bufferedReader(Charsets.UTF_8).use { it.readText() }
    assertTrue(
      "Trailer embed must keep opt-in youtube-nocookie.com",
      appJs.contains("youtube-nocookie.com/embed/")
    )
    assertTrue(
      "Trailer iframe must allow fullscreen, encrypted-media, picture-in-picture",
      appJs.contains("""allow="fullscreen; encrypted-media; picture-in-picture; autoplay"""")
    )
    assertTrue(
      "Trailer iframe must declare allowfullscreen and playsinline",
      appJs.contains("allowfullscreen playsinline")
    )
  }

  @Test
  fun mainActivityHandlesHttpsInviteAndCustomSchemeDeepLinks() {
    val httpsIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://filmsammlung.github.io/invite/AB12CD34"))
    val httpsController = Robolectric.buildActivity(MainActivity::class.java, httpsIntent).create()
    assertTrue("MainActivity should stay alive for HTTPS invite deep link", !httpsController.get().isFinishing)
    httpsController.destroy()

    val schemeIntent = Intent(Intent.ACTION_VIEW, Uri.parse("filmsammlung://join?code=XY98ZW76"))
    val schemeController = Robolectric.buildActivity(MainActivity::class.java, schemeIntent).create()
    assertTrue("MainActivity should stay alive for custom scheme invite link", !schemeController.get().isFinishing)
    schemeController.destroy()
  }

  private fun findFirstWebView(root: android.view.View?): android.webkit.WebView? {
    if (root == null) return null
    if (root is android.webkit.WebView) return root
    if (root is android.view.ViewGroup) {
      for (i in 0 until root.childCount) {
        val hit = findFirstWebView(root.getChildAt(i))
        if (hit != null) return hit
      }
    }
    return null
  }

  @Test
  fun webChromeClientAttachesAndDetachesFullscreenCustomViewSynchronously() {
    val inviteIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://filmsammlung.github.io/invite/AB12CD34"))
    val controller = Robolectric.buildActivity(MainActivity::class.java, inviteIntent).setup()
    val activity = controller.get()
    org.robolectric.shadows.ShadowLooper.idleMainLooper()

    assertTrue(
      "MainActivity should capture invite payload AB12CD34",
      activity.getLastInvitePayloadForTest() == "AB12CD34"
    )

    val webView = activity.getActiveWebViewForTest() ?: findFirstWebView(activity.window.decorView)
    org.junit.Assert.assertNotNull("Expected WebView inside MainActivity decorView", webView)

    // Ensure WebChromeClient survives lifecycle pause/resume without premature disposal
    controller.pause().resume()
    org.robolectric.shadows.ShadowLooper.idleMainLooper()

    val chromeClient = webView!!.webChromeClient ?: activity.getWebChromeClientForTest()
    org.junit.Assert.assertNotNull("Expected WebChromeClient configured on WebView", chromeClient)

    val customView = android.widget.FrameLayout(activity)
    var hiddenCalled = false
    val callback = android.webkit.WebChromeClient.CustomViewCallback {
      hiddenCalled = true
    }

    chromeClient!!.onShowCustomView(customView, callback)
    assertTrue("Custom view must be attached immediately after onShowCustomView", customView.parent != null)
    assertTrue("Custom view must be attached to window", customView.isAttachedToWindow)
    val parentView = customView.parent as android.view.View
    assertTrue("Fullscreen parent container must be visible", parentView.visibility == android.view.View.VISIBLE)
    assertTrue("Activity fullscreen state must be true after onShowCustomView", activity.isVideoFullscreenForTest())

    chromeClient.onHideCustomView()
    assertFalse("Custom view must be detached after onHideCustomView", customView.parent != null)
    assertTrue("CustomViewCallback.onCustomViewHidden() must be invoked on hide", hiddenCalled)
    assertFalse("Activity fullscreen state must be false after onHideCustomView", activity.isVideoFullscreenForTest())

    controller.destroy()
  }

  @Test
  fun webViewConfiguresNoCacheAndConflictModalAssetsBundled() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val html = context.assets.open("filmsammlung.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
    assertTrue("viewport-fit=cover should be present", html.contains("viewport-fit=cover"))
    assertTrue("#group-conflict-dialog must exist in bundled HTML", html.contains("id=\"group-conflict-dialog\""))
    assertTrue("#btn-group-conflict-merge must exist in bundled HTML", html.contains("id=\"btn-group-conflict-merge\""))
    assertTrue("#group-conflict-diag-readout must exist in bundled HTML", html.contains("id=\"group-conflict-diag-readout\""))

    val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
    val activity = controller.get()
    org.robolectric.shadows.ShadowLooper.idleMainLooper()

    val webView = activity.getActiveWebViewForTest() ?: findFirstWebView(activity.window.decorView)
    org.junit.Assert.assertNotNull("Expected WebView inside MainActivity", webView)
    assertTrue(
      "WebView must disable stale HTTP caching with LOAD_NO_CACHE",
      webView!!.settings.cacheMode == android.webkit.WebSettings.LOAD_NO_CACHE
    )
    assertFalse(
      "WebView must disable builtInZoomControls",
      webView.settings.builtInZoomControls
    )

    val req = object : android.webkit.WebResourceRequest {
      override fun getUrl(): Uri = Uri.parse("https://filmsammlung.local/filmsammlung.html")
      override fun isForMainFrame(): Boolean = true
      override fun isRedirect(): Boolean = false
      override fun hasGesture(): Boolean = false
      override fun getMethod(): String = "GET"
      override fun getRequestHeaders(): MutableMap<String, String> = mutableMapOf()
    }
    val res = webView.webViewClient?.shouldInterceptRequest(webView, req)
    org.junit.Assert.assertNotNull("Expected intercepted response for filmsammlung.local", res)
    val cacheControl = res?.responseHeaders?.get("Cache-Control") ?: ""
    assertTrue(
      "Local WebView assets must emit Cache-Control no-store",
      cacheControl.contains("no-store")
    )

    controller.destroy()
  }
}
