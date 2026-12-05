package in.lumivision.app;

import android.app.*;
import android.os.Bundle;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.*;
import android.widget.*;
import androidx.appcompat.app.AppCompatActivity;
import org.json.*;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.*;

public class MainActivity extends AppCompatActivity {
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private LinearLayout root,content,bar;
    private String role="customer", userName="", userEmail="", userPhone="";
    private static final int GREEN=Color.rgb(16,45,42), GOLD=Color.rgb(198,166,107), CREAM=Color.rgb(248,247,241), INK=Color.rgb(37,55,49);
    private EditText emailField,passwordField,nameField,phoneField,ageField,notesField;
    private Spinner genderSpinner,serviceSpinner,timeSpinner;
    private TextView message;
    private String selectedDate=new SimpleDateFormat("yyyy-MM-dd",Locale.US).format(new Date());
    private JSONArray slots=new JSONArray();

    @Override public void onCreate(Bundle b){super.onCreate(b);getWindow().setStatusBarColor(GREEN);getWindow().setNavigationBarColor(GREEN);getWindow().getDecorView().setSystemUiVisibility(0);restoreSession();}
    private void restoreSession(){if(SessionStore.get(this)==null){showWelcome();return;}io.execute(()->{try{JSONObject r=ApiClient.request(this,"/me","GET",null);JSONObject u=r.optJSONObject("user");if(u==null)throw new Exception("Session expired");userName=u.optString("name","");userEmail=u.optString("email","");userPhone=u.optString("phone","");role=u.optString("role","customer");runOnUiThread(()->showDashboard());}catch(Exception e){SessionStore.clear(this);runOnUiThread(()->showWelcome());}});}
    private GradientDrawable shape(int color,int stroke){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(14));if(stroke!=0)d.setStroke(dp(1),stroke);return d;}
    private int dp(float v){return (int)(v*getResources().getDisplayMetrics().density);}
    private TextView text(String s,int size,int color,boolean bold){TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);t.setPadding(0,dp(4),0,dp(4));return t;}
    private EditText edit(String hint,int type){EditText e=new EditText(this);e.setSingleLine(type!=0);e.setHint(hint);e.setTextSize(15);e.setTextColor(INK);e.setHintTextColor(Color.GRAY);e.setInputType(type);e.setPadding(dp(14),dp(11),dp(14),dp(11));e.setBackground(shape(Color.WHITE,0xFFE3E0D6));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);content.addView(e,p);return e;}
    private Button button(String label,Runnable action){Button b=new Button(this);b.setText(label);b.setTextColor(Color.WHITE);b.setAllCaps(false);b.setTextSize(14);b.setBackground(shape(GREEN,0));b.setOnClickListener(v->action.run());LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);content.addView(b,p);return b;}
    private void frame(String subtitle){
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(CREAM);setContentView(root);
        bar=new LinearLayout(this);bar.setOrientation(LinearLayout.VERTICAL);bar.setPadding(dp(22),dp(18),dp(22),dp(16));bar.setBackgroundColor(GREEN);root.addView(bar);
        TextView brand=text("◉  L U M I V I S I O N",19,GOLD,true);bar.addView(brand);bar.addView(text("EYE & VISION CARE  ·  KAKATPUR",10,Color.WHITE,true));
        if(subtitle!=null)bar.addView(text(subtitle,13,Color.WHITE,false));
        ScrollView scroll=new ScrollView(this);root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        content=new LinearLayout(this);content.setOrientation(LinearLayout.VERTICAL);content.setPadding(dp(20),dp(20),dp(20),dp(24));scroll.addView(content);
    }
    private void heading(String title,String desc){content.addView(text(title,23,GREEN,true));if(desc!=null)content.addView(text(desc,13,Color.DKGRAY,false));}
    private void setMessage(String s){if(message!=null)message.setText(s);}
    private void showWelcome(){
        frame("YOUR EYE CARE, IN YOUR HAND");
        heading("Welcome to LUMIVISION","Optometry-led eye care and curated eyewear.");
        content.addView(text("Choose how you want to continue.",15,INK,true));
        button("Patient sign in",()->showLogin(false));
        button("Admin sign in",()->showLogin(true));
        button("Create patient account",()->showRegister());
        content.addView(text("Your appointments and account are securely connected to the existing LUMIVISION service.",12,Color.DKGRAY,false));
    }
    private void showLogin(boolean admin){
        role=admin?"admin":"customer";frame(admin?"ADMIN ACCESS":"PATIENT ACCOUNT");heading(admin?"Administrator sign in":"Patient sign in",admin?"Clinic administration only":"Sign in to manage your appointments.");
        emailField=edit("Email address",android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS|android.text.InputType.TYPE_CLASS_TEXT);
        passwordField=edit("Password",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        message=text("",13,Color.RED,false);content.addView(message);
        button("Sign in",()->login(false));
        button("Back",()->showWelcome());
    }
    private void showRegister(){
        role="customer";frame("NEW PATIENT ACCOUNT");heading("Create account","Use your own email and a strong password.");
        nameField=edit("Full name",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        emailField=edit("Email address",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        passwordField=edit("Password (minimum 10 characters)",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        message=text("",13,Color.RED,false);content.addView(message);
        button("Create account",()->login(true));button("Back to sign in",()->showWelcome());
    }
    private void login(boolean register){
        String email=emailField.getText().toString().trim(),pass=passwordField.getText().toString();
        if(email.isEmpty()||pass.isEmpty()){setMessage("Enter your email and password.");return;}
        JSONObject data=new JSONObject();try{data.put("email",email);data.put("password",pass);if(register)data.put("name",nameField.getText().toString().trim());else data.put("login_type",role.equals("admin")?"admin":"patient");}catch(Exception ignored){}
        setMessage("Connecting securely…");
        String endpoint=register?"/register":"/login";
        io.execute(()->{try{JSONObject result=ApiClient.request(this,endpoint,"POST",data);JSONObject u=result.optJSONObject("user");if(u==null)throw new Exception("The server did not return an account.");userName=u.optString("name","");userEmail=u.optString("email","");userPhone=u.optString("phone","");role=u.optString("role","customer");runOnUiThread(()->showDashboard());}catch(Exception e){runOnUiThread(()->setMessage(e.getMessage()));}});
    }
    private void showDashboard(){
        frame(role.equals("admin")?"CLINIC ADMINISTRATION":"PATIENT DASHBOARD");
        heading("Hello, "+(userName.isEmpty()?"there":userName),"LUMIVISION Eye & Vision Care");
        if(role.equals("admin")){
            button("View and manage appointments",()->loadAppointments(true));
            button("Refresh appointments",()->loadAppointments(true));
        }else{
            button("Book an eye check-up",()->showBooking());
            button("My appointments",()->loadAppointments(false));
            button("My profile",()->showProfile());
        }
        button("Refresh dashboard",()->showDashboard());
        button("Sign out",()->logout());
    }
    private void showProfile(){
        frame("MY PROFILE");heading("Profile details","Update your patient contact information.");
        nameField=edit("Full name",android.text.InputType.TYPE_CLASS_TEXT);nameField.setText(userName);
        phoneField=edit("Mobile number",android.text.InputType.TYPE_CLASS_PHONE);phoneField.setText(userPhone);
        message=text("",13,Color.RED,false);content.addView(message);
        button("Save profile",()->{JSONObject x=new JSONObject();try{x.put("name",nameField.getText().toString().trim());x.put("phone",phoneField.getText().toString().trim());}catch(Exception ignored){}io.execute(()->{try{ApiClient.request(this,"/profile","PATCH",x);userName=x.optString("name");userPhone=x.optString("phone");runOnUiThread(()->setMessage("Profile updated."));}catch(Exception e){runOnUiThread(()->setMessage(e.getMessage()));}});});
        button("Back",()->showDashboard());
    }
    private void showBooking(){
        frame("APPOINTMENT BOOKING");heading("Book your eye check-up","Clinic hours: 09:00–16:00 · India Standard Time");
        serviceSpinner=new Spinner(this);String[] services={"Complete Eye Check-up","Paediatric Eye Care","Myopia Control Management","Vision Therapy","Spectacle Consultation","Contact Lens Consultation","ROP Screening"};serviceSpinner.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,services));content.addView(serviceSpinner);
        nameField=edit("Patient full name",android.text.InputType.TYPE_CLASS_TEXT);nameField.setText(userName);
        phoneField=edit("Patient mobile number",android.text.InputType.TYPE_CLASS_PHONE);phoneField.setText(userPhone);
        EditText patientEmail=edit("Patient email",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);patientEmail.setText(userEmail);
        ageField=edit("Patient age",android.text.InputType.TYPE_CLASS_NUMBER);
        genderSpinner=new Spinner(this);genderSpinner.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Male","Female","Other","Prefer not to say"}));content.addView(genderSpinner);
        TextView date=text("Appointment date: "+selectedDate,15,INK,true);content.addView(date);
        button("Choose date",()->{Calendar c=Calendar.getInstance();new DatePickerDialog(this,(v,y,m,d)->{selectedDate=String.format(Locale.US,"%04d-%02d-%02d",y,m+1,d);date.setText("Appointment date: "+selectedDate);loadSlots();},c.get(Calendar.YEAR),c.get(Calendar.MONTH),c.get(Calendar.DAY_OF_MONTH)).show();});
        timeSpinner=new Spinner(this);timeSpinner.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Choose date to load available times"}));content.addView(timeSpinner);
        notesField=edit("Additional notes (optional)",0);notesField.setMinLines(2);
        CheckBox consent=new CheckBox(this);consent.setText("I consent to LUMIVISION using these details to manage this appointment.");consent.setTextColor(INK);content.addView(consent);
        message=text("",13,Color.RED,false);content.addView(message);
        button("Check available times",()->loadSlots());
        button("Submit appointment request",()->{
            if(!consent.isChecked()){setMessage("Please provide appointment consent.");return;}
            JSONObject x=new JSONObject();try{x.put("service",serviceSpinner.getSelectedItem().toString());x.put("preferred_date",selectedDate);x.put("preferred_time",timeSpinner.getSelectedItem().toString());x.put("patient_name",nameField.getText().toString().trim());x.put("patient_phone",phoneField.getText().toString().trim());x.put("patient_email",patientEmail.getText().toString().trim());x.put("patient_age",Integer.parseInt(ageField.getText().toString()));x.put("patient_gender",genderSpinner.getSelectedItem().toString());x.put("notes",notesField.getText().toString());x.put("consent",true);}catch(Exception e){setMessage("Complete all required patient details and select an available time.");return;}
            setMessage("Submitting appointment…");io.execute(()->{try{JSONObject result=ApiClient.request(this,"/appointments","POST",x);runOnUiThread(()->{setMessage("Request received. Reference: "+result.optString("id")+" · Status: requested");});}catch(Exception e){runOnUiThread(()->setMessage(e.getMessage()));}});
        });
        button("Back to dashboard",()->showDashboard());
    }
    private void loadSlots(){
        setMessage("Loading live availability…");String date=selectedDate;
        io.execute(()->{try{JSONObject r=ApiClient.request(this,"/appointment-slots?date="+date,"GET",null);JSONArray a=r.optJSONArray("slots");ArrayList<String> available=new ArrayList<>();if(a!=null)for(int i=0;i<a.length();i++){JSONObject s=a.getJSONObject(i);if(s.optBoolean("available"))available.add(s.optString("time"));}runOnUiThread(()->{slots=a;if(timeSpinner!=null){if(available.isEmpty())available.add("No available times");timeSpinner.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,available));}setMessage(available.size()==1&&available.get(0).startsWith("No ")? "No times available on this date. Choose another date.":"Live availability loaded.");});}catch(Exception e){runOnUiThread(()->setMessage(e.getMessage()));}});
    }
    private void loadAppointments(boolean admin){
        frame(admin?"ALL APPOINTMENTS":"MY APPOINTMENTS");heading(admin?"Appointment management":"Your appointments","Live records from the LUMIVISION appointment system.");
        message=text("Loading appointments…",13,Color.DKGRAY,false);content.addView(message);
        io.execute(()->{try{JSONObject r=ApiClient.request(this,"/appointments","GET",null);JSONArray a=r.optJSONArray("appointments");runOnUiThread(()->renderAppointments(a,admin));}catch(Exception e){runOnUiThread(()->setMessage(e.getMessage()));}});
    }
    private void renderAppointments(JSONArray a,boolean admin){
        content.removeAllViews();heading(admin?"Appointment management":"Your appointments","Showing records returned by the clinic server.");
        if(a==null||a.length()==0)content.addView(text("No appointments found.",14,Color.DKGRAY,false));
        else for(int i=0;i<a.length();i++){JSONObject ap=a.optJSONObject(i);if(ap==null)continue;LinearLayout card=new LinearLayout(this);card.setOrientation(LinearLayout.VERTICAL);card.setPadding(dp(14),dp(12),dp(14),dp(12));card.setBackground(shape(Color.WHITE,0xFFE1DCCF));LinearLayout.LayoutParams cp=new LinearLayout.LayoutParams(-1,-2);cp.bottomMargin=dp(10);content.addView(card,cp);
            String patient=ap.optString("patient_name",ap.optString("name","Patient"));
            card.addView(text(admin?patient:ap.optString("service","Eye care"),16,GREEN,true));
            card.addView(text(ap.optString("service","")+"\n"+ap.optString("preferred_date","")+"  ·  "+ap.optString("preferred_time","")+"\nStatus: "+ap.optString("status","requested"),13,INK,false));
            if(admin){String id=ap.optString("id");Spinner status=new Spinner(this);status.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"requested","confirmed","completed","cancelled"}));String current=ap.optString("status","requested");status.setSelection(Math.max(0,Arrays.asList("requested","confirmed","completed","cancelled").indexOf(current)));card.addView(status);Button save=new Button(this);save.setText("Update status");save.setOnClickListener(v->{JSONObject x=new JSONObject();try{x.put("id",id);x.put("status",status.getSelectedItem().toString());}catch(Exception ignored){}io.execute(()->{try{ApiClient.request(this,"/admin/appointment-status","PATCH",x);runOnUiThread(()->loadAppointments(true));}catch(Exception e){runOnUiThread(()->new AlertDialog.Builder(this).setMessage(e.getMessage()).setPositiveButton("OK",null).show());}});});card.addView(save);}
        }
        button("Refresh",()->loadAppointments(admin));button("Back to dashboard",()->showDashboard());
    }
    private void logout(){io.execute(()->{try{ApiClient.request(this,"/logout","POST",new JSONObject());}catch(Exception ignored){}SessionStore.clear(this);runOnUiThread(()->showWelcome());});}
    @Override public void onBackPressed(){showDashboard();}
    @Override protected void onDestroy(){io.shutdown();super.onDestroy();}
}
