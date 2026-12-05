package in.lumivision.app;

import android.app.AlertDialog;
import android.os.Bundle;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.widget.*;
import androidx.appcompat.app.AppCompatActivity;
import org.json.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class PatientAccountActivity extends AppCompatActivity {
 private final ExecutorService io=Executors.newSingleThreadExecutor();
 private static final int GREEN=Color.rgb(7,55,43),DEEP=Color.rgb(4,39,31),GOLD=Color.rgb(197,158,78),CREAM=Color.rgb(250,246,235),INK=Color.rgb(28,53,44),MUTED=Color.rgb(104,115,105);
 private LinearLayout content;private TextView status;
 @Override protected void onCreate(Bundle b){super.onCreate(b);getWindow().setStatusBarColor(DEEP);getWindow().setNavigationBarColor(DEEP);showHome();}
 private int dp(float x){return (int)(x*getResources().getDisplayMetrics().density);}
 private GradientDrawable bg(int c,int stroke){GradientDrawable d=new GradientDrawable();d.setColor(c);d.setCornerRadius(dp(14));if(stroke!=0)d.setStroke(dp(1),stroke);return d;}
 private TextView t(String s,int z,int c,boolean bold){TextView v=new TextView(this);v.setText(s);v.setTextSize(z);v.setTextColor(c);if(bold)v.setTypeface(Typeface.DEFAULT,Typeface.BOLD);v.setPadding(0,dp(3),0,dp(3));return v;}
 private LinearLayout col(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
 private void frame(String title){LinearLayout root=col();root.setBackgroundColor(CREAM);setContentView(root);LinearLayout h=col();h.setPadding(dp(18),dp(14),dp(18),dp(14));h.setBackgroundColor(DEEP);root.addView(h);h.addView(t("◉  L U M I V I S I O N",19,GOLD,true));h.addView(t("EYE & VISION CARE  ·  KAKATPUR",10,Color.WHITE,true));h.addView(t(title.toUpperCase(),11,0xFFE8D6A7,true));ScrollView sc=new ScrollView(this);root.addView(sc,new LinearLayout.LayoutParams(-1,0,1));content=col();content.setPadding(dp(16),dp(16),dp(16),dp(24));sc.addView(content);TextView back=t("←  BACK",12,0xFFE8D6A7,true);back.setPadding(dp(18),dp(12),dp(18),dp(12));back.setBackgroundColor(DEEP);root.addView(back);back.setOnClickListener(v->finish());}
 private void card(LinearLayout inside){inside.setPadding(dp(14),dp(12),dp(14),dp(12));inside.setBackground(bg(Color.WHITE,0xFFE4D9C4));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);content.addView(inside,p);}
 private void btn(String text,Runnable r){TextView b=t(text,13,GREEN,true);b.setGravity(Gravity.CENTER);b.setPadding(dp(12),dp(12),dp(12),dp(12));b.setBackground(bg(0xFFF8F3E7,GOLD));b.setOnClickListener(v->r.run());LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(9);content.addView(b,p);}
 private void showHome(){
  frame("MY ACCOUNT");content.addView(t("Your LUMIVISION account",23,GREEN,true));content.addView(t("Invoices, rewards and saved eyewear are connected to your existing clinic account.",12,MUTED,false));
  btn("MY INVOICES & RECEIPTS",()->loadInvoices());btn("LUMIVISION REWARDS",()->loadLoyalty());btn("MY SAVED EYEWEAR",()->startActivity(new android.content.Intent(this,StoreActivity.class)));btn("CHANGE PASSWORD",()->changePassword());
 }

 private void changePassword(){
  frame("CHANGE PASSWORD");content.addView(t("Update your account password",21,GREEN,true));
  EditText current=field("Current password"),next=field("New password (10 characters minimum)"),confirm=field("Confirm new password");current.setInputType(129);next.setInputType(129);confirm.setInputType(129);
  btn("UPDATE PASSWORD",()->{String a=current.getText().toString(),b=next.getText().toString(),c=confirm.getText().toString();if(b.length()<10||!b.equals(c)){dialog("New passwords must match and contain at least 10 characters.");return;}try{JSONObject x=new JSONObject().put("current_password",a).put("new_password",b);io.execute(()->{try{ApiClient.request(this,"/change-password","POST",x);runOnUiThread(()->dialog("Password changed successfully."));}catch(Exception e){runOnUiThread(()->dialog(e.getMessage()));}});}catch(Exception e){dialog(e.getMessage());}},true);
 }
 private EditText field(String hint){EditText e=new EditText(this);e.setSingleLine(true);e.setHint(hint);e.setTextSize(14);e.setPadding(dp(12),dp(9),dp(12),dp(9));e.setBackground(bg(Color.WHITE,0xFFE4D9C4));content.addView(e);return e;}
 private void dialog(String s){new AlertDialog.Builder(this).setTitle("LUMIVISION").setMessage(s).setPositiveButton("OK",null).show();}

 private void loadInvoices(){
  frame("MY INVOICES");content.addView(t("Invoices & receipts",22,GREEN,true));status=t("Loading invoices…",12,MUTED,false);content.addView(status);
  io.execute(()->{try{JSONObject r=ApiClient.request(this,"/billing/invoices","GET",null);JSONArray a=r.optJSONArray("invoices");runOnUiThread(()->{content.removeView(status);if(a==null||a.length()==0){content.addView(t("No invoices are available yet.",13,MUTED,false));return;}for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);if(x==null)continue;LinearLayout c=col();c.addView(t(x.optString("id"),15,GREEN,true));c.addView(t(x.optString("created_at"),10,MUTED,false));c.addView(t("Total ₹"+x.optInt("total_amount")+"  ·  Paid ₹"+x.optInt("paid_amount"),13,INK,true));c.addView(t("Balance ₹"+Math.max(0,x.optInt("total_amount")-x.optInt("paid_amount"))+"  ·  "+x.optString("payment_status"),12,MUTED,false));card(c);}});}catch(Exception e){runOnUiThread(()->status.setText(e.getMessage()));}});
 }
 private void loadLoyalty(){
  frame("LUMIVISION REWARDS");content.addView(t("Your loyalty membership",22,GREEN,true));status=t("Loading rewards…",12,MUTED,false);content.addView(status);
  io.execute(()->{try{JSONObject r=ApiClient.request(this,"/loyalty","GET",null);runOnUiThread(()->renderLoyalty(r));}catch(Exception e){runOnUiThread(()->status.setText(e.getMessage()));}});
 }
 private void renderLoyalty(JSONObject r){
  content.removeView(status);LinearLayout c=col();c.addView(t(r.optString("tier","Member")+" tier",23,GREEN,true));c.addView(t(r.optInt("balance")+" points available",18,GOLD,true));c.addView(t("Points earned: "+r.optInt("earned")+"  ·  Redeemed: "+r.optInt("redeemed"),12,MUTED,false));c.addView(t(r.optBoolean("enrolled")?"Membership active":"Not enrolled",12,INK,false));card(c);
  if(r.optBoolean("enrolled"))btn("LEAVE REWARDS PROGRAMME",()->changeMembership(false));else btn("JOIN REWARDS PROGRAMME",()->changeMembership(true));
  content.addView(t("Recent points activity",16,GREEN,true));JSONArray h=r.optJSONArray("history");if(h==null||h.length()==0)content.addView(t("No points activity yet.",12,MUTED,false));else for(int i=0;i<h.length();i++){JSONObject x=h.optJSONObject(i);if(x==null)continue;LinearLayout row=col();row.addView(t((x.optInt("points")>0?"+":"")+x.optInt("points")+" points",14,GREEN,true));row.addView(t(x.optString("description")+"\n"+x.optString("created_at"),11,MUTED,false));card(row);}
 }
 private void changeMembership(boolean join){
  io.execute(()->{try{ApiClient.request(this,join?"/loyalty/join":"/loyalty/leave","POST",new JSONObject());runOnUiThread(()->loadLoyalty());}catch(Exception e){runOnUiThread(()->new AlertDialog.Builder(this).setMessage(e.getMessage()).setPositiveButton("OK",null).show());}});
 }
 @Override protected void onDestroy(){io.shutdown();super.onDestroy();}
}
