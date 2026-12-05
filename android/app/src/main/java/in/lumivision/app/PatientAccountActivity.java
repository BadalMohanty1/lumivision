package in.lumivision.app;

import android.app.AlertDialog;
import android.os.Bundle;
import android.content.Intent;
import android.net.Uri;
import com.razorpay.Checkout;
import java.util.ArrayList;
import java.util.List;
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
 private static final int GREEN=Color.rgb(7,61,53),DEEP=Color.rgb(4,43,38),GOLD=Color.rgb(198,166,107),CREAM=Color.rgb(248,250,247),INK=Color.rgb(28,53,44),MUTED=Color.rgb(104,115,105);
 private LinearLayout content;private TextView status;private List<String> pendingPdfLines=new ArrayList<>();private String pendingPdfTitle="Invoice";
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
  btn("MY INVOICES & RECEIPTS",()->loadInvoices());btn("LUMIVISION REWARDS",()->loadLoyalty());btn("MY SAVED EYEWEAR",()->startActivity(new android.content.Intent(this,StoreActivity.class)));btn("CHANGE PASSWORD",()->changePassword());btn("DELETE MY ACCOUNT",()->deleteAccount());
 }

 private void changePassword(){
  frame("CHANGE PASSWORD");content.addView(t("Update your account password",21,GREEN,true));
  EditText current=field("Current password"),next=field("New password (10 characters minimum)"),confirm=field("Confirm new password");current.setInputType(129);next.setInputType(129);confirm.setInputType(129);
  btn("UPDATE PASSWORD",()->{String a=current.getText().toString(),b=next.getText().toString(),c=confirm.getText().toString();if(b.length()<10||!b.equals(c)){dialog("New passwords must match and contain at least 10 characters.");return;}try{JSONObject x=new JSONObject().put("current_password",a).put("new_password",b);io.execute(()->{try{ApiClient.request(this,"/change-password","POST",x);runOnUiThread(()->dialog("Password changed successfully."));}catch(Exception e){runOnUiThread(()->dialog(e.getMessage()));}});}catch(Exception e){dialog(e.getMessage());}});
 }
 private EditText field(String hint){EditText e=new EditText(this);e.setSingleLine(true);e.setHint(hint);e.setTextSize(14);e.setPadding(dp(12),dp(9),dp(12),dp(9));e.setBackground(bg(Color.WHITE,0xFFE4D9C4));content.addView(e);return e;}
 private void dialog(String s){new AlertDialog.Builder(this).setTitle("LUMIVISION").setMessage(s).setPositiveButton("OK",null).show();}

 private void loadInvoices(){
  frame("MY INVOICES");content.addView(t("Invoices & receipts",22,GREEN,true));status=t("Loading invoices…",12,MUTED,false);content.addView(status);
  io.execute(()->{try{JSONObject r=ApiClient.request(this,"/billing/invoices","GET",null);JSONArray a=r.optJSONArray("invoices");runOnUiThread(()->{content.removeView(status);if(a==null||a.length()==0){content.addView(t("No invoices are available yet.",13,MUTED,false));return;}for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);if(x==null)continue;LinearLayout card=col();card.addView(t(x.optString("id"),15,GREEN,true));card.addView(t(x.optString("created_at"),10,MUTED,false));card.addView(t("Total ₹"+x.optInt("total_amount")+"  ·  Paid ₹"+x.optInt("paid_amount"),13,INK,true));card.addView(t("Balance ₹"+Math.max(0,x.optInt("total_amount")-x.optInt("paid_amount"))+"  ·  "+x.optString("payment_status"),12,MUTED,false));TextView export=t("SAVE INVOICE PDF  ↓",11,GREEN,true);export.setPadding(dp(8),dp(9),dp(8),dp(9));export.setBackground(bg(0xFFF8F3E7,GOLD));card.addView(export);export.setOnClickListener(v->exportInvoice(x));card(card);}});}catch(Exception e){runOnUiThread(()->status.setText(e.getMessage()));}});
 }
 private void exportInvoice(JSONObject invoice){
  ArrayList<String> lines=new ArrayList<>();lines.add("Invoice: "+invoice.optString("id"));lines.add("Date: "+invoice.optString("created_at"));lines.add("Customer: "+invoice.optString("customer_name",invoice.optString("account_name","Patient")));lines.add("Payment status: "+invoice.optString("payment_status"));lines.add("");lines.add("ITEMS");
  try{JSONArray items=new JSONArray(invoice.optString("items_json","[]"));for(int i=0;i<items.length();i++){JSONObject item=items.optJSONObject(i);if(item!=null)lines.add(item.optString("name")+" | Qty "+item.optInt("quantity")+" | Unit ₹"+item.optInt("unit_price")+" | Total ₹"+item.optInt("line_total"));}}catch(Exception ignored){}
  lines.add("");lines.add("Subtotal: ₹"+invoice.optInt("subtotal"));lines.add("Discount: ₹"+invoice.optInt("discount_amount"));lines.add("Tax: ₹"+invoice.optInt("tax_amount"));lines.add("Total: ₹"+invoice.optInt("total_amount"));lines.add("Paid: ₹"+invoice.optInt("paid_amount"));lines.add("Balance: ₹"+Math.max(0,invoice.optInt("total_amount")-invoice.optInt("paid_amount")));pendingPdfTitle="LUMIVISION-"+invoice.optString("id");pendingPdfLines=lines;createPdfFile();
 }
 private void createPdfFile(){Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT);intent.addCategory(Intent.CATEGORY_OPENABLE);intent.setType("application/pdf");intent.putExtra(Intent.EXTRA_TITLE,pendingPdfTitle.replaceAll("[^A-Za-z0-9._-]","_")+".pdf");startActivityForResult(intent,902);}
 @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){super.onActivityResult(requestCode,resultCode,data);if(requestCode==902&&resultCode==RESULT_OK&&data!=null&&data.getData()!=null){Uri uri=data.getData();io.execute(()->{try{ClinicPdf.write(this,uri,pendingPdfTitle,pendingPdfLines);runOnUiThread(()->dialog("PDF saved successfully."));}catch(Exception e){runOnUiThread(()->dialog(e.getMessage()));}});}}
 private void deleteAccount(){
  LinearLayout form=col();form.setPadding(dp(8),dp(6),dp(8),dp(6));EditText password=new EditText(this);password.setHint("Current account password");password.setInputType(129);EditText confirmation=new EditText(this);confirmation.setHint("Type DELETE MY ACCOUNT exactly");form.addView(password);form.addView(confirmation);
  new AlertDialog.Builder(this).setTitle("Delete LUMIVISION account").setMessage("This permanently removes sign-in access, revokes sessions and account-only data. Clinical, appointment, order, invoice, payment and audit records may be retained where required for care, legal, accounting, security or dispute purposes. This action cannot be undone.").setView(form).setNegativeButton("Cancel",null).setPositiveButton("DELETE ACCOUNT",(d,w)->{String pass=password.getText().toString(),phrase=confirmation.getText().toString();if(pass.length()<10||!"DELETE MY ACCOUNT".equals(phrase)){dialog("Enter your current password and the exact confirmation phrase.");return;}try{JSONObject request=new JSONObject().put("password",pass).put("confirmation",phrase);io.execute(()->{try{JSONObject result=ApiClient.request(this,"/account/delete","POST",request);SessionStore.clear(this);Checkout.clearUserData(this);runOnUiThread(()->new AlertDialog.Builder(this).setTitle("Account deletion completed").setMessage(result.optString("message","Your sign-in account has been deleted.")).setPositiveButton("Close",(a,b)->finish()).show());}catch(Exception e){runOnUiThread(()->dialog(e.getMessage()));}});}catch(Exception e){dialog(e.getMessage());}}).show();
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
