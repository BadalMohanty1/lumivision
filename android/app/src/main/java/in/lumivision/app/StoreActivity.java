package in.lumivision.app;

import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.widget.*;
import androidx.appcompat.app.AppCompatActivity;
import org.json.*;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.net.HttpURLConnection;
import java.net.URL;
import java.io.InputStream;
import com.razorpay.Checkout;
import com.razorpay.PaymentData;
import com.razorpay.PaymentResultWithDataListener;

public class StoreActivity extends AppCompatActivity implements PaymentResultWithDataListener {
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private static final int GREEN=Color.rgb(7,61,53),DEEP=Color.rgb(4,43,38),GOLD=Color.rgb(198,166,107),CREAM=Color.rgb(248,250,247),INK=Color.rgb(28,53,44),MUTED=Color.rgb(104,115,105);
    private LinearLayout root,content,footer;
    private EditText search;
    private Spinner category;
    private TextView status,bagCount;
    private JSONArray products=new JSONArray();
    private final ArrayList<JSONObject> bag=new ArrayList<>();
    private final HashSet<Integer> wishlist=new HashSet<>();
    private String categoryFilter="All";
    private String userName="",userPhone="",pendingOrderId="";
    private final String[] categories={"All","men","women","kids","sunglasses","accessories"};

    @Override protected void onCreate(Bundle state){super.onCreate(state);getWindow().setStatusBarColor(DEEP);getWindow().setNavigationBarColor(DEEP);pendingOrderId=getSharedPreferences("lv_pending_payment",MODE_PRIVATE).getString("order_id","");Checkout.preload(getApplicationContext());loadProfile();showStore();}
    private int dp(float x){return (int)(x*getResources().getDisplayMetrics().density);}
    private GradientDrawable bg(int c,int stroke,int radius){GradientDrawable d=new GradientDrawable();d.setColor(c);d.setCornerRadius(dp(radius));if(stroke!=0)d.setStroke(dp(1),stroke);return d;}
    private TextView t(String s,int size,int color,boolean bold){TextView v=new TextView(this);v.setText(s);v.setTextSize(size);v.setTextColor(color);if(bold)v.setTypeface(Typeface.DEFAULT,Typeface.BOLD);v.setPadding(0,dp(3),0,dp(3));return v;}
    private LinearLayout col(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
    private void base(String title){root=col();root.setBackgroundColor(CREAM);setContentView(root);LinearLayout head=col();head.setPadding(dp(18),dp(14),dp(18),dp(14));head.setBackgroundColor(DEEP);root.addView(head);head.addView(t("◉  L U M I V I S I O N",19,GOLD,true));head.addView(t("EYE & VISION CARE  ·  KAKATPUR",10,Color.WHITE,true));head.addView(t(title.toUpperCase(Locale.ROOT),11,0xFFE8D6A7,true));ScrollView sc=new ScrollView(this);root.addView(sc,new LinearLayout.LayoutParams(-1,0,1));content=col();content.setPadding(dp(16),dp(16),dp(16),dp(26));sc.addView(content);footer=new LinearLayout(this);footer.setPadding(dp(16),dp(10),dp(16),dp(10));footer.setBackgroundColor(DEEP);root.addView(footer);TextView back=t("←  BACK TO LUMIVISION",12,0xFFE8D6A7,true);footer.addView(back);back.setOnClickListener(v->finish());}
    private void card(LinearLayout p,LinearLayout c){c.setPadding(dp(14),dp(13),dp(14),dp(13));c.setBackground(bg(Color.WHITE,0xFFE4D9C4,16));LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=dp(10);p.addView(c,lp);}
    private TextView button(String label,Runnable click,boolean primary){TextView b=t(label,13,primary?Color.WHITE:GREEN,true);b.setGravity(Gravity.CENTER);b.setPadding(dp(12),dp(11),dp(12),dp(11));b.setBackground(bg(primary?GREEN:CREAM,primary?0:GOLD,12));b.setOnClickListener(v->click.run());return b;}
    private void loadProfile(){io.execute(()->{try{JSONObject r=ApiClient.request(this,"/me","GET",null),u=r.optJSONObject("user");if(u!=null){userName=u.optString("name","");userPhone=u.optString("phone","");}}catch(Exception ignored){}});}
    private void showStore(){
        base("Eyewear boutique");
        LinearLayout intro=col();intro.addView(t("Find your everyday frame.",22,GREEN,true));intro.addView(t("Browse the current LUMIVISION catalogue. Stock and prices are confirmed by the clinic.",12,MUTED,false));card(content,intro);
        LinearLayout controls=col();search=new EditText(this);search.setSingleLine(true);search.setTextSize(14);search.setHint("Search frames, material or style");search.setPadding(dp(12),dp(10),dp(12),dp(10));search.setBackground(bg(Color.WHITE,0xFFE4D9C4,10));controls.addView(search);
        category=new Spinner(this);category.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,categories));controls.addView(category);content.addView(controls);
        LinearLayout bar=new LinearLayout(this);bar.setGravity(Gravity.CENTER_VERTICAL);TextView saved=t("♡  SAVED ITEMS",11,GREEN,true);bar.addView(saved,new LinearLayout.LayoutParams(0,-2,1));saved.setOnClickListener(v->showWishlist());bagCount=t("BAG 0",12,GREEN,true);bar.addView(bagCount);bagCount.setOnClickListener(v->showBag());content.addView(bar);status=t("Loading catalogue…",12,MUTED,false);content.addView(status);
        LinearLayout list=col();content.addView(list);list.setTag("products");
        search.addTextChangedListener(new TextWatcher(){public void beforeTextChanged(CharSequence s,int st,int c,int a){}public void onTextChanged(CharSequence s,int st,int before,int count){renderProducts(list);}public void afterTextChanged(Editable e){}});
        category.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener(){public void onNothingSelected(AdapterView<?> p){}public void onItemSelected(AdapterView<?> p,View v,int pos,long id){categoryFilter=categories[pos];renderProducts(list);}});
        loadProducts(list);loadWishlist();
        content.addView(button("View shopping bag",()->showBag(),true));
        content.addView(button("My orders",()->showOrders(),false));
    }
    private void loadProducts(LinearLayout host){io.execute(()->{try{JSONObject r=ApiClient.request(this,"/products","GET",null);products=r.optJSONArray("products");if(products==null)products=new JSONArray();runOnUiThread(()->{status.setText(products.length()+" catalogue item(s)");renderProducts(host);});}catch(Exception e){runOnUiThread(()->status.setText(e.getMessage()));}});}
    private void loadWishlist(){io.execute(()->{try{JSONObject r=ApiClient.request(this,"/wishlist","GET",null);JSONArray a=r.optJSONArray("items");wishlist.clear();if(a!=null)for(int i=0;i<a.length();i++)wishlist.add(a.optInt(i));}catch(Exception ignored){}});}
    private void renderProducts(LinearLayout host){
        host.removeAllViews();String q=search==null?"":search.getText().toString().trim().toLowerCase(Locale.ROOT);int shown=0;
        for(int i=0;i<products.length();i++){JSONObject p=products.optJSONObject(i);if(p==null)continue;String cat=p.optString("category","");if(!"All".equals(categoryFilter)&&!cat.equalsIgnoreCase(categoryFilter))continue;String hay=(p.optString("name","")+" "+p.optString("material","")+" "+p.optString("shape","")+" "+p.optString("description","")).toLowerCase(Locale.ROOT);if(!q.isEmpty()&&!hay.contains(q))continue;shown++;
            LinearLayout cardBody=col();String imageUrl=p.optString("image_url","");if(!imageUrl.isEmpty()){ImageView photo=new ImageView(this);photo.setScaleType(ImageView.ScaleType.CENTER_CROP);photo.setBackground(bg(0xFFEAF0E8,0xFFD8E2D7,14));LinearLayout.LayoutParams ip=new LinearLayout.LayoutParams(-1,dp(170));ip.bottomMargin=dp(10);cardBody.addView(photo,ip);loadProductImage(photo,imageUrl);}
            LinearLayout top=new LinearLayout(this);top.setGravity(Gravity.CENTER_VERTICAL);TextView emblem=t("◉",28,GOLD,true);emblem.setGravity(Gravity.CENTER);emblem.setBackground(bg(0xFFEAF0E8,0xFFD8E2D7,14));emblem.setPadding(dp(16),dp(12),dp(16),dp(12));top.addView(emblem);LinearLayout info=col();info.setPadding(dp(12),0,0,0);info.addView(t(p.optString("name","Frame"),16,GREEN,true));info.addView(t(cap(p.optString("category",""))+"  ·  "+cap(p.optString("shape","")),11,MUTED,false));info.addView(t(p.optString("material",""),11,MUTED,false));top.addView(info,new LinearLayout.LayoutParams(0,-2,1));cardBody.addView(top);
            cardBody.addView(t("₹"+p.optInt("price")+"   ·   Stock: "+p.optInt("stock"),15,GREEN,true));if(!p.optString("description","").isEmpty())cardBody.addView(t(p.optString("description"),11,MUTED,false));if(!p.optString("colour","").isEmpty())cardBody.addView(t("Colour: "+p.optString("colour"),11,MUTED,false));if(!p.optString("eye_size","").isEmpty())cardBody.addView(t("Size: "+p.optString("eye_size")+" / "+p.optString("bridge_size")+" / "+p.optString("temple_length"),10,MUTED,false));
            LinearLayout actions=new LinearLayout(this);actions.setOrientation(LinearLayout.HORIZONTAL);int id=p.optInt("id");TextView add=button(p.optInt("stock")>0?"Add to bag":"Out of stock",()->addToBag(p),true);actions.addView(add,new LinearLayout.LayoutParams(0,-2,1));TextView wish=button(wishlist.contains(id)?"♥ Saved":"♡ Save",()->toggleWishlist(id),false);LinearLayout.LayoutParams wp=new LinearLayout.LayoutParams(dp(104),-2);wp.leftMargin=dp(8);actions.addView(wish,wp);cardBody.addView(actions);card(host,cardBody);
        }
        if(shown==0)host.addView(t("No matching eyewear found.",13,MUTED,false));
    }
    private void loadProductImage(ImageView image,String path){io.execute(()->{HttpURLConnection conn=null;try{String full=path.startsWith("http")?path:"https://lumivision.in"+path;conn=(HttpURLConnection)new URL(full).openConnection();conn.setConnectTimeout(12000);conn.setReadTimeout(15000);conn.setUseCaches(true);conn.setRequestProperty("Accept","image/*");Bitmap bitmap;try(InputStream in=conn.getInputStream()){bitmap=BitmapFactory.decodeStream(in);}if(bitmap!=null)runOnUiThread(()->image.setImageBitmap(bitmap));}catch(Exception ignored){}finally{if(conn!=null)conn.disconnect();}});}
    private String cap(String s){if(s==null||s.isEmpty())return "";return s.substring(0,1).toUpperCase(Locale.ROOT)+s.substring(1);}
    private void addToBag(JSONObject product){if(product.optInt("stock")<1){toast("This item is currently out of stock.");return;}bag.add(product);updateBagCount();toast("Added to your bag.");}
    private void updateBagCount(){if(bagCount!=null)bagCount.setText("BAG "+bag.size());}
    private void toggleWishlist(int productId){
        io.execute(()->{try{JSONObject b=new JSONObject().put("product_id",productId);if(wishlist.contains(productId)){ApiClient.request(this,"/wishlist?product_id="+productId,"DELETE",null);wishlist.remove(productId);}else{ApiClient.request(this,"/wishlist","POST",b);wishlist.add(productId);}runOnUiThread(()->{toast(wishlist.contains(productId)?"Saved to wishlist.":"Removed from wishlist.");LinearLayout host=(LinearLayout)content.findViewWithTag("products");if(host!=null)renderProducts(host);});}catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});
    }
    private void showWishlist(){
        base("Saved wishlist");TextView msg=t("Your saved frames are linked to your LUMIVISION account.",12,MUTED,false);content.addView(msg);
        io.execute(()->{try{JSONObject r=ApiClient.request(this,"/wishlist","GET",null);JSONArray ids=r.optJSONArray("items");HashSet<Integer> set=new HashSet<>();if(ids!=null)for(int i=0;i<ids.length();i++)set.add(ids.optInt(i));JSONObject cat=ApiClient.request(this,"/products","GET",null);JSONArray ps=cat.optJSONArray("products");runOnUiThread(()->{if(ps==null||ps.length()==0){content.addView(t("No items available.",13,MUTED,false));return;}for(int i=0;i<ps.length();i++){JSONObject p=ps.optJSONObject(i);if(p!=null&&set.contains(p.optInt("id"))){LinearLayout c=col();c.addView(t(p.optString("name"),15,GREEN,true));c.addView(t("₹"+p.optInt("price")+" · "+p.optString("material"),12,MUTED,false));c.addView(button("Add to bag",()->addToBag(p),true));c.addView(button("Remove from wishlist",()->toggleWishlist(p.optInt("id")),false));card(content,c);}}});}catch(Exception e){runOnUiThread(()->msg.setText(e.getMessage()));}});
    }
    private void showBag(){
        base("Shopping bag");if(bag.isEmpty()){content.addView(t("Your bag is empty.",16,GREEN,true));content.addView(button("Continue shopping",()->showStore(),true));return;}
        int total=0;for(JSONObject p:bag){LinearLayout c=col();c.addView(t(p.optString("name"),15,GREEN,true));c.addView(t("₹"+p.optInt("price"),12,MUTED,false));c.addView(button("Remove item",()->{bag.remove(p);showBag();},false));card(content,c);total+=p.optInt("price");}
        TextView sum=t("Indicative subtotal: ₹"+total,18,GREEN,true);content.addView(sum);content.addView(t("Final stock, price and delivery availability will be confirmed by LUMIVISION.",11,MUTED,false));
        content.addView(button("Proceed to checkout",()->checkout(),true));content.addView(button("Continue shopping",()->showStore(),false));
    }
    private void checkout(){
        LinearLayout form=col();form.setPadding(dp(8),dp(4),dp(8),dp(4));
        EditText name=entry("Full name",userName),phone=entry("Mobile number",userPhone),address=entry("Complete delivery address","");
        form.addView(name);form.addView(phone);form.addView(address);Spinner pay=new Spinner(this);pay.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Cash on Delivery (COD)","Pay online with Razorpay (UPI / Cards / Net Banking)"}));form.addView(pay);
        new AlertDialog.Builder(this).setTitle("Secure your order").setView(form).setNegativeButton("Cancel",null).setPositiveButton("Continue",(d,w)->{
            String fullName=name.getText().toString().trim(),mobile=phone.getText().toString().trim(),delivery=address.getText().toString().trim();
            if(fullName.length()<2||mobile.length()<10||delivery.length()<8){toast("Enter your full name, phone number and delivery address.");return;}
            placeOrder(pay.getSelectedItemPosition()==1?"RAZORPAY":"COD",fullName,mobile,delivery);
        }).show();
    }
    private void placeOrder(String method,String fullName,String mobile,String delivery){
        if(method.equals("RAZORPAY")&&!pendingOrderId.isEmpty()){requestRazorpayCheckout(pendingOrderId);return;}
        JSONArray items=new JSONArray();try{for(JSONObject p:bag){JSONObject item=new JSONObject();item.put("id",p.optInt("id"));items.put(item);}}catch(JSONException ex){toast("Could not prepare the order. Please retry.");return;}
        JSONObject meta=new JSONObject();try{meta.put("type","lumivision_checkout");meta.put("payment_method",method);meta.put("payment_status",method.equals("RAZORPAY")?"created":"cash_on_delivery");meta.put("customer_name",fullName);meta.put("customer_phone",mobile);meta.put("delivery_address",delivery);}catch(Exception ignored){}
        JSONObject payload=new JSONObject();try{payload.put("items",items);payload.put("notes",meta.toString());}catch(Exception ignored){}
        io.execute(()->{try{JSONObject result=ApiClient.request(this,"/orders","POST",payload);String localId=result.optString("id");if(method.equals("COD")){bag.clear();runOnUiThread(()->{updateBagCount();new AlertDialog.Builder(this).setTitle("Order request received").setMessage("Order reference: "+localId+"\nAmount: ₹"+result.optInt("total")+"\nStatus: placed\n\nLUMIVISION will confirm stock, final price and delivery availability.").setPositiveButton("View my orders",(x,y)->showOrders()).show();});}else{pendingOrderId=localId;getSharedPreferences("lv_pending_payment",MODE_PRIVATE).edit().putString("order_id",localId).apply();requestRazorpayCheckout(localId);}}catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});
    }
    private void requestRazorpayCheckout(String localId){
        io.execute(()->{try{JSONObject payment=ApiClient.request(this,"/payments/create","POST",new JSONObject().put("order_id",localId));runOnUiThread(()->openRazorpay(payment));}catch(Exception e){runOnUiThread(()->toast(e.getMessage()));}});
    }
    private void openRazorpay(JSONObject payment){
        try{Checkout checkout=new Checkout();checkout.setKeyID(payment.optString("key_id"));JSONObject options=new JSONObject();options.put("name","LUMIVISION Eye & Vision Care");options.put("description","Eyewear order "+payment.optString("local_order_id"));options.put("order_id",payment.optString("razorpay_order_id"));options.put("currency",payment.optString("currency","INR"));options.put("amount",String.valueOf(payment.optLong("amount")));options.put("image","https://lumivision.in/favicon.ico");options.put("theme.color","#174E49");JSONObject prefill=payment.optJSONObject("prefill");if(prefill!=null){options.put("prefill.email",prefill.optString("email",""));options.put("prefill.contact",prefill.optString("contact",""));options.put("prefill.name",prefill.optString("name",""));}checkout.open(this,options);}catch(Exception e){toast("Could not open Razorpay checkout: "+e.getMessage());}
    }
    @Override public void onPaymentSuccess(String paymentId,PaymentData paymentData){
        String localId=pendingOrderId;if(localId.isEmpty())localId=getSharedPreferences("lv_pending_payment",MODE_PRIVATE).getString("order_id","");final String verifiedOrderId=localId;
        try{JSONObject verify=new JSONObject();verify.put("order_id",verifiedOrderId);verify.put("razorpay_payment_id",paymentId);verify.put("razorpay_order_id",paymentData==null?"":paymentData.getOrderId());verify.put("razorpay_signature",paymentData==null?"":paymentData.getSignature());
            io.execute(()->{try{JSONObject result=ApiClient.request(this,"/payments/verify","POST",verify);if(!"captured".equals(result.optString("payment_status")))throw new Exception("The server has not confirmed payment capture. Refresh your orders before trying again.");bag.clear();pendingOrderId="";getSharedPreferences("lv_pending_payment",MODE_PRIVATE).edit().remove("order_id").apply();runOnUiThread(()->{updateBagCount();new AlertDialog.Builder(this).setTitle("Payment verified").setMessage("Payment captured and verified by LUMIVISION.\nOrder: "+verifiedOrderId+"\nPayment: "+paymentId).setPositiveButton("View my orders",(d,w)->showOrders()).show();});}catch(Exception e){runOnUiThread(()->toast("Payment callback received, but server verification is not complete: "+e.getMessage()+". Do not pay again until you check your order."));}});
        }catch(Exception e){toast("Payment verification could not be prepared. Do not retry payment until you check your order.");}
    }
    @Override public void onPaymentError(int code,String response,PaymentData paymentData){toast("Payment not confirmed (code "+code+"). Your order remains pending. "+(response==null?"":response));}
    private EditText entry(String hint,String val){EditText e=new EditText(this);e.setHint(hint);e.setText(val);e.setTextSize(14);e.setPadding(dp(12),dp(8),dp(12),dp(8));return e;}
    private void showOrders(){
        base("My orders");TextView msg=t("Loading order history…",12,MUTED,false);content.addView(msg);
        io.execute(()->{try{JSONObject r=ApiClient.request(this,"/orders","GET",null);JSONArray a=r.optJSONArray("orders");runOnUiThread(()->{content.removeView(msg);if(a==null||a.length()==0){content.addView(t("No orders yet.",14,MUTED,false));return;}for(int i=0;i<a.length();i++){JSONObject o=a.optJSONObject(i);if(o==null)continue;LinearLayout c=col();c.addView(t("Order "+o.optString("id"),14,GREEN,true));c.addView(t("₹"+o.optInt("total_amount")+"  ·  "+o.optString("status"),12,MUTED,false));c.addView(t(o.optString("created_at"),10,MUTED,false));try{JSONArray it=new JSONArray(o.optString("items_json","[]"));for(int j=0;j<it.length();j++){JSONObject p=it.optJSONObject(j);if(p!=null)c.addView(t(p.optString("name")+"  ₹"+p.optInt("price"),11,INK,false));}}catch(Exception ignored){}card(content,c);}});}catch(Exception e){runOnUiThread(()->msg.setText(e.getMessage()));}});
    }
    private void toast(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
    @Override protected void onDestroy(){io.shutdown();super.onDestroy();}
}
