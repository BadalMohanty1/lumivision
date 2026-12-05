package in.lumivision.app;

import android.app.AlertDialog;
import android.os.Bundle;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.widget.*;
import androidx.appcompat.app.AppCompatActivity;
import org.json.*;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class ClinicInfoActivity extends AppCompatActivity {
 private final ExecutorService io=Executors.newSingleThreadExecutor();
 private static final int GREEN=Color.rgb(7,61,53),DEEP=Color.rgb(4,43,38),GOLD=Color.rgb(198,166,107),CREAM=Color.rgb(248,250,247),INK=Color.rgb(28,53,44),MUTED=Color.rgb(104,115,105);
 private LinearLayout content;private EditText chatReply;private String chatId="",supportToken="",customerName="",customerPhone="";
 @Override protected void onCreate(Bundle b){super.onCreate(b);getWindow().setStatusBarColor(DEEP);getWindow().setNavigationBarColor(DEEP);loadAccount();showHome();}
 private int dp(float x){return (int)(x*getResources().getDisplayMetrics().density);}
 private GradientDrawable bg(int c,int stroke){GradientDrawable d=new GradientDrawable();d.setColor(c);d.setCornerRadius(dp(14));if(stroke!=0)d.setStroke(dp(1),stroke);return d;}
 private TextView t(String s,int z,int c,boolean bold){TextView v=new TextView(this);v.setText(s);v.setTextSize(z);v.setTextColor(c);if(bold)v.setTypeface(Typeface.DEFAULT,Typeface.BOLD);v.setPadding(0,dp(3),0,dp(3));return v;}
 private LinearLayout col(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
 private void frame(String title){LinearLayout root=col();root.setBackgroundColor(CREAM);setContentView(root);LinearLayout h=col();h.setPadding(dp(18),dp(14),dp(18),dp(14));h.setBackgroundColor(DEEP);root.addView(h);h.addView(t("◉  L U M I V I S I O N",19,GOLD,true));h.addView(t("EYE & VISION CARE  ·  KAKATPUR",10,Color.WHITE,true));h.addView(t(title.toUpperCase(Locale.ROOT),11,0xFFE8D6A7,true));ScrollView sc=new ScrollView(this);root.addView(sc,new LinearLayout.LayoutParams(-1,0,1));content=col();content.setPadding(dp(16),dp(16),dp(16),dp(24));sc.addView(content);TextView back=t("←  BACK",12,0xFFE8D6A7,true);back.setPadding(dp(18),dp(12),dp(18),dp(12));back.setBackgroundColor(DEEP);root.addView(back);back.setOnClickListener(v->finish());}
 private void card(LinearLayout c){c.setPadding(dp(14),dp(13),dp(14),dp(13));c.setBackground(bg(Color.WHITE,0xFFE4D9C4));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);content.addView(c,p);}
 private void btn(String label,Runnable run,boolean primary){TextView b=t(label,12,primary?Color.WHITE:GREEN,true);b.setGravity(Gravity.CENTER);b.setPadding(dp(12),dp(11),dp(12),dp(11));b.setBackground(bg(primary?GREEN:0xFFF8F3E7,primary?0:GOLD));b.setOnClickListener(v->run.run());LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(9);content.addView(b,p);}
 private void loadAccount(){io.execute(()->{try{JSONObject r=ApiClient.request(this,"/me","GET",null),u=r.optJSONObject("user");if(u!=null){customerName=u.optString("name","");customerPhone=u.optString("phone","");}}catch(Exception ignored){}});}
 private void showHome(){
  frame("CLINIC & PATIENT SUPPORT");content.addView(t("Care that is clear and personal.",22,GREEN,true));content.addView(t("LUMIVISION Eye & Vision Care · Kakatpur, Odisha",12,MUTED,false));
  service("◉","Complete Eye Check-up","Vision assessment, refraction and eye health review.");
  service("✧","Paediatric Eye Care","Age-appropriate assessment and vision guidance for children.");
  service("◎","Myopia Control Management","Monitoring and management discussions for progressive myopia.");
  service("◌","Contact Lens Consultation","Contact lens assessment, fitting guidance and care instructions.");
  service("◇","Binocular Vision Assessment","Assessment of eye teaming, focusing and visual comfort.");
  service("✚","Eye Health Screening","Screening and referral guidance when indicated.");
  service("⌑","Frames & Lenses","Optical frame selection and lens consultation.");
  btn("CALL LUMIVISION · 93485 28182",()->open("tel:9348528182"),true);
  btn("WHATSAPP THE CLINIC",()->open("https://wa.me/919348528182"),false);
  btn("DIRECTIONS TO KAKATPUR CLINIC",()->open("https://www.google.com/maps/search/?api=1&query=LUMIVISION+Eye+and+Vision+Care+Kakatpur+Odisha"),false);
  btn("START CUSTOMER SUPPORT CHAT",()->startSupport(),false);
  btn("LUMIVISION AI ASSISTANT",()->open("https://lumivision.in/#lv-free-assistant"),false);
  newsletter();
  content.addView(t("Patient information",16,GREEN,true));
  btn("PRIVACY POLICY",()->open("https://lumivision.in/#privacy-policy"),false);
  btn("TERMS & CONDITIONS",()->open("https://lumivision.in/#terms-policy"),false);
  btn("SHIPPING & RETURNS",()->open("https://lumivision.in/#shipping-policy"),false);
 }
 private void service(String icon,String title,String desc){LinearLayout c=col();c.addView(t(icon+"  "+title,15,GREEN,true));c.addView(t(desc,11,MUTED,false));card(c);}
 private void newsletter(){
  LinearLayout c=col();c.addView(t("LUMIVISION updates",16,GREEN,true));c.addView(t("Receive clinic and eyewear updates by email.",11,MUTED,false));EditText email=entry("Email address","");CheckBox consent=new CheckBox(this);consent.setText("I agree to receive email updates.");consent.setTextColor(INK);c.addView(email);c.addView(consent);TextView send=t("SUBSCRIBE",11,GREEN,true);send.setGravity(Gravity.CENTER);send.setPadding(dp(10),dp(10),dp(10),dp(10));send.setBackground(bg(0xFFF7F1E5,GOLD));c.addView(send);TextView result=t("",11,MUTED,false);c.addView(result);send.setOnClickListener(v->{try{JSONObject x=new JSONObject().put("email",email.getText().toString().trim()).put("consent",consent.isChecked());io.execute(()->{try{ApiClient.request(this,"/newsletter/subscribe","POST",x);runOnUiThread(()->result.setText("Thank you for subscribing."));}catch(Exception e){runOnUiThread(()->result.setText(e.getMessage()));}});}catch(Exception e){result.setText(e.getMessage());}});card(c);
 }
 private void startSupport(){
  LinearLayout f=col();EditText name=entry("Your name",customerName),phone=entry("Mobile number",customerPhone),message=entry("How can we help?","");message.setMinLines(3);f.addView(name);f.addView(phone);f.addView(message);
  new AlertDialog.Builder(this).setTitle("Start a support chat").setView(f).setNegativeButton("Cancel",null).setPositiveButton("Start",(d,w)->{try{JSONObject x=new JSONObject().put("name",name.getText().toString().trim()).put("phone",phone.getText().toString().trim()).put("message",message.getText().toString().trim());io.execute(()->{try{JSONObject r=ApiClient.request(this,"/support/start","POST",x);chatId=r.optString("chat_id");supportToken=r.optString("access_token");runOnUiThread(()->showChat());}catch(Exception e){runOnUiThread(()->dialog(e.getMessage()));}});}catch(Exception e){dialog(e.getMessage());}}).show();
 }
 private void showChat(){
  frame("CUSTOMER SUPPORT CHAT");content.addView(t("Your conversation with LUMIVISION",18,GREEN,true));LinearLayout thread=col();content.addView(thread);chatReply=entry("Type your message","");chatReply.setMinLines(2);content.addView(chatReply);btn("SEND MESSAGE",()->sendSupportMessage(thread),true);btn("REFRESH MESSAGES",()->loadSupportMessages(thread),false);loadSupportMessages(thread);
 }
 private Map<String,String> supportHeaders(){HashMap<String,String> h=new HashMap<>();h.put("x-support-token",supportToken);return h;}
 private void loadSupportMessages(LinearLayout thread){
  if(chatId.isEmpty()||supportToken.isEmpty())return;
  io.execute(()->{try{JSONObject r=ApiClient.request(this,"/support/messages?chat_id="+chatId,"GET",null,supportHeaders());JSONArray a=r.optJSONArray("messages");runOnUiThread(()->{thread.removeAllViews();if(a==null)return;for(int i=0;i<a.length();i++){JSONObject m=a.optJSONObject(i);if(m!=null){LinearLayout bubble=col();bubble.addView(t(("executive".equals(m.optString("sender_type"))?"LUMIVISION":"You")+": "+m.optString("message"),12,INK,false));bubble.addView(t(m.optString("created_at"),9,MUTED,false));cardIn(thread,bubble);}}});}catch(Exception e){runOnUiThread(()->dialog(e.getMessage()));}});
 }
 private void sendSupportMessage(LinearLayout thread){
  String msg=chatReply.getText().toString().trim();if(msg.isEmpty()){Toast.makeText(this,"Type a message first.",Toast.LENGTH_SHORT).show();return;}
  try{JSONObject x=new JSONObject().put("chat_id",chatId).put("message",msg);io.execute(()->{try{ApiClient.request(this,"/support/messages","POST",x,supportHeaders());runOnUiThread(()->{chatReply.setText("");loadSupportMessages(thread);});}catch(Exception e){runOnUiThread(()->dialog(e.getMessage()));}});}catch(Exception e){dialog(e.getMessage());}
 }
 private void cardIn(LinearLayout parent,LinearLayout c){c.setPadding(dp(10),dp(9),dp(10),dp(9));c.setBackground(bg(Color.WHITE,0xFFE4D9C4));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(7);parent.addView(c,p);}
 private EditText entry(String hint,String value){EditText e=new EditText(this);e.setHint(hint);e.setText(value);e.setTextSize(13);e.setTextColor(INK);e.setPadding(dp(10),dp(7),dp(10),dp(7));e.setBackground(bg(Color.WHITE,0xFFE4D9C4));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(7);return e;}
 private void open(String uri){try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(uri)));}catch(Exception e){dialog("Unable to open this link on the device.");}}
 private void dialog(String m){new AlertDialog.Builder(this).setTitle("LUMIVISION").setMessage(m).setPositiveButton("OK",null).show();}
 @Override protected void onDestroy(){io.shutdown();super.onDestroy();}
}
