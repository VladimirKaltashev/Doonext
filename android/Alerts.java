package app.doonext.preview;
import android.app.*;
import android.content.*;
import android.net.Uri;
import org.json.*;
public class Alerts extends BroadcastReceiver {
  static PendingIntent alarm(Context c,JSONObject item)throws JSONException{
    return PendingIntent.getBroadcast(c,0,new Intent(c,Alerts.class).setAction("notify").setData(Uri.parse("doonext:task/"+item.getLong("id"))).putExtra("title",item.getString("title")).putExtra("time",item.getString("time")),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
  }
  static synchronized void replace(Context c,String raw){
    SharedPreferences p=c.getSharedPreferences("alerts",0);
    AlarmManager am=c.getSystemService(AlarmManager.class);
    try{
      JSONArray old=new JSONArray(p.getString("list","[]")),list=new JSONArray(raw);
      for(int i=0;i<old.length();i++)am.cancel(alarm(c,old.getJSONObject(i)));
      p.edit().putString("list",raw).apply();
      for(int i=0;i<list.length();i++){
        JSONObject item=list.getJSONObject(i);
        long when=item.getLong("at");
        if(when>System.currentTimeMillis())am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,when,alarm(c,item));
      }
    }catch(JSONException ex){android.util.Log.e("Doonext","Invalid reminder");}
  }
  public void onReceive(Context c,Intent in){
    if(!"notify".equals(in.getAction())){replace(c,c.getSharedPreferences("alerts",0).getString("list","[]"));return;}
    NotificationManager nm=c.getSystemService(NotificationManager.class);
    if(!nm.areNotificationsEnabled())return;
    nm.createNotificationChannel(new NotificationChannel("tasks","Задачи",NotificationManager.IMPORTANCE_DEFAULT));
    PendingIntent open=PendingIntent.getActivity(c,0,new Intent(c,Main.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP),PendingIntent.FLAG_IMMUTABLE);
    nm.notify(in.getDataString(),1,new Notification.Builder(c,"tasks").setSmallIcon(R.drawable.tick).setContentTitle(in.getStringExtra("title")).setContentText(in.getStringExtra("time").isEmpty()?"Напоминание":"К "+in.getStringExtra("time")).setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(open).setAutoCancel(true).build());
  }
}
