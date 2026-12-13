package app.doonext.preview;
import android.app.*;
import android.content.*;
import android.os.*;
import android.webkit.*;
import android.view.*;
import android.net.Uri;
import java.io.*;
import org.json.*;
public class Main extends Activity {
  WebView web;
  static final String HOME="https://appassets.androidplatform.net/index.html";
  public void onCreate(Bundle saved){
    super.onCreate(saved);
    web=new WebView(this);
    android.widget.FrameLayout root=new android.widget.FrameLayout(this);root.addView(web);setContentView(root);
    if(Build.VERSION.SDK_INT>=30){
      getWindow().setDecorFitsSystemWindows(false);
      root.setOnApplyWindowInsetsListener((v,w)->{
        android.graphics.Insets i=w.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
        v.setPadding(i.left,i.top,i.right,i.bottom); return WindowInsets.CONSUMED;
      });
      root.requestApplyInsets();
    }
    WebSettings cfg=web.getSettings();
    cfg.setAllowFileAccess(false);cfg.setAllowContentAccess(false);
    cfg.setJavaScriptEnabled(true);cfg.setDomStorageEnabled(true);
    web.setWebViewClient(new WebViewClient(){
      public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
      public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
        if(HOME.equals(r.getUrl().toString()))try{
          return new WebResourceResponse("text/html","UTF-8",getAssets().open("index.html"));
        }catch(IOException ex){}
        return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
      }
    });
    web.setWebChromeClient(new WebChromeClient());
    web.addJavascriptInterface(new Bridge(),"Device");
    try(InputStream stream=getAssets().open("index.html")){
      ByteArrayOutputStream out=new ByteArrayOutputStream();
      byte[] block=new byte[8192];
      for(int n;(n=stream.read(block))!=-1;)out.write(block,0,n);
      web.loadDataWithBaseURL(HOME,out.toString("UTF-8"),"text/html","UTF-8",HOME);
    }catch(IOException e){throw new IllegalStateException(e);}
  }
  public void onBackPressed(){
    web.evaluateJavascript("if(document.querySelector('.shade')){closeSheet();true}else{false}",s->{if(!"true".equals(s))finish();});
  }
  public void onConfigurationChanged(android.content.res.Configuration next){super.onConfigurationChanged(next);}
  protected void onResume(){super.onResume();if(web!=null)web.evaluateJavascript("if(typeof rollover==='function')rollover()",null);}
  public void onRequestPermissionsResult(int code,String[] perms,int[] grants){
    super.onRequestPermissionsResult(code,perms,grants);
    if(code==5)web.evaluateJavascript("if(typeof permissionChanged==='function')permissionChanged()",null);
  }
  class Bridge {
    @JavascriptInterface public void theme(boolean dark){
      runOnUiThread(()->{
        int color=dark?0xff101112:0xffffffff;
        getWindow().getDecorView().setBackgroundColor(color);
        getWindow().setStatusBarColor(color);getWindow().setNavigationBarColor(color);
        if(Build.VERSION.SDK_INT>=30)getWindow().getInsetsController().setSystemBarsAppearance(dark?0:24,24);
        else getWindow().getDecorView().setSystemUiVisibility(dark?0:8208);
      });
    }
    @JavascriptInterface public boolean enabled(){return getSystemService(NotificationManager.class).areNotificationsEnabled();}
    @JavascriptInterface public void permission(){
      runOnUiThread(()->{
        if(Build.VERSION.SDK_INT>=33&&!enabled())requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},5);
        else if(!enabled())startActivity(new Intent("android.settings.APP_NOTIFICATION_SETTINGS").putExtra("android.provider.extra.APP_PACKAGE",getPackageName()));
      });
    }
    @JavascriptInterface public void telegram(){
      runOnUiThread(()->{try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse("https://t.me/tasks_planner29_bot")));}catch(ActivityNotFoundException e){android.widget.Toast.makeText(Main.this,"Открой @tasks_planner29_bot в Telegram",1).show();}});
    }
    @JavascriptInterface public void alarms(String json){Alerts.replace(Main.this,json);}
  }
}
