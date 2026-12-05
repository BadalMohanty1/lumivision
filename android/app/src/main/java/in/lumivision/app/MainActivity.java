package in.lumivision.app;

import android.app.*;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.*;
import android.widget.*;
import androidx.appcompat.app.AppCompatActivity;
import org.json.*;
import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.*;

public class MainActivity extends AppCompatActivity {
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private LinearLayout root,content,header,footer;
    private String role="customer",userName="",userEmail="",userPhone="",selectedPatientEmail="";
    private static final int GREEN=Color.rgb(7,61,53),DEEP=Color.rgb(4,43,38),GOLD=Color.rgb(198,166,107),CREAM=Color.rgb(248,250,247),INK=Color.rgb(28,53,44),MUTED=Color.rgb(104,115,105),WHITE=Color.WHITE;
    private EditText emailField,passwordField,nameField,phoneField,ageField,notesField;
    private Spinner genderSpinner,serviceSpinner,timeSpinner;
    private TextView message;
    private String selectedDate=new SimpleDateFormat("yyyy-MM-dd",Locale.US).format(new Date());
    private JSONArray latestAppointments=new JSONArray();
    private java.util.List<String> pendingPdfLines=new java.util.ArrayList<>();
    private String pendingPdfTitle="Clinical-record";

    @Override public void onCreate(Bundle b){super.onCreate(b);getWindow().setStatusBarColor(DEEP);getWindow().setNavigationBarColor(DEEP);restoreSession();}
    private int dp(float v){return (int)(v*getResources().getDisplayMetrics().density);}
    private GradientDrawable bg(int color,int stroke,float radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));if(stroke!=0)d.setStroke(dp(1),stroke);return d;}
    private TextView txt(String s,int size,int color,boolean bold){TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(color);if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);t.setPadding(0,dp(3),0,dp(3));return t;}
    private LinearLayout column(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
    private LinearLayout row(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.HORIZONTAL);l.setGravity(Gravity.CENTER_VERTICAL);return l;}
    private void space(LinearLayout target,int height){View v=new View(this);target.addView(v,new LinearLayout.LayoutParams(1,dp(height)));}
    private void restoreSession(){if(SessionStore.get(this)==null){showWelcome();return;}io.execute(()->{try{JSONObject r=ApiClient.request(this,"/me","GET",null);JSONObject u=r.optJSONObject("user");if(u==null)throw new Exception("Session expired. Please sign in again.");applyUser(u);runOnUiThread(()->showDashboard());}catch(Exception e){SessionStore.clear(this);runOnUiThread(()->showWelcome());}});}
    private void applyUser(JSONObject u){userName=u.optString("name","");userEmail=u.optString("email","");userPhone=u.optString("phone","");role=u.optString("role","customer");}
    private void frame(String section){
        root=column();root.setBackgroundColor(CREAM);setContentView(root);
        header=column();header.setPadding(dp(22),dp(20),dp(22),dp(19));header.setBackground(bg(DEEP,0,0));root.addView(header);
        LinearLayout brand=row();TextView eye=txt("◉",27,GOLD,true);eye.setGravity(Gravity.CENTER);eye.setBackground(bg(0xFF174F45,GOLD,40));eye.setPadding(dp(9),dp(5),dp(9),dp(5));brand.addView(eye);TextView word=txt(" LUMIVISION",21,GOLD,true);word.setLetterSpacing(.16f);brand.addView(word);header.addView(brand);
        space(header,3);TextView sub=txt("EYE & VISION CARE  ·  KAKATPUR, ODISHA",10,0xFFE7EEE9,true);sub.setLetterSpacing(.10f);header.addView(sub);
        if(section!=null){space(header,6);header.addView(txt(section.toUpperCase(Locale.ROOT),11,0xFFE8D6A7,true));}
        ScrollView sc=new ScrollView(this);sc.setFillViewport(false);root.addView(sc,new LinearLayout.LayoutParams(-1,0,1));
        content=column();content.setPadding(dp(18),dp(18),dp(18),dp(24));sc.addView(content);
        footer=row();footer.setPadding(dp(6),dp(7),dp(6),dp(7));footer.setBackground(bg(DEEP,0,0));root.addView(footer,new LinearLayout.LayoutParams(-1,-2));
        addNav();
    }
    private void addNav(){
        String[] labels=role.equals("admin")?new String[]{"⌂\nHome","▤\nAppointments","♙\nPatients","☻\nProfile"}:new String[]{"⌂\nHome","▤\nAppointments","Rx\nRecords","☻\nProfile"};
        Runnable[] actions=role.equals("admin")?new Runnable[]{()->showDashboard(),()->loadAppointments(true),()->loadPatients(),()->showProfile()}:new Runnable[]{()->showDashboard(),()->loadAppointments(false),()->loadRecords(),()->showProfile()};
        for(int i=0;i<labels.length;i++){final int ix=i;TextView n=txt(labels[i],10,0xFFF1E8D5,true);n.setGravity(Gravity.CENTER);n.setLineSpacing(dp(2),1f);n.setPadding(dp(3),dp(8),dp(3),dp(8));footer.addView(n,new LinearLayout.LayoutParams(0,-2,1));n.setOnClickListener(v->actions[ix].run());}
    }
    private void heading(String title,String desc){content.addView(txt(title,25,GREEN,true));if(desc!=null)content.addView(txt(desc,13,MUTED,false));space(content,12);}
    private void card(LinearLayout parent,LinearLayout inside,int stroke){inside.setPadding(dp(14),dp(13),dp(14),dp(13));inside.setBackground(bg(WHITE,stroke,18));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(12);parent.addView(inside,p);}
    private TextView action(String label,boolean primary,Runnable run){TextView b=txt(label,14,primary?WHITE:GREEN,true);b.setGravity(Gravity.CENTER);b.setPadding(dp(14),dp(13),dp(14),dp(13));b.setBackground(bg(primary?GREEN:CREAM,primary?0:GOLD,14));b.setOnClickListener(v->run.run());LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(10);content.addView(b,p);return b;}
    private EditText field(String hint,int type){EditText e=new EditText(this);e.setSingleLine(type!=0);e.setHint(hint);e.setTextSize(14);e.setTextColor(INK);e.setHintTextColor(MUTED);e.setInputType(type);e.setPadding(dp(14),dp(10),dp(14),dp(10));e.setBackground(bg(WHITE,0xFFE4D9C4,12));LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.bottomMargin=dp(9);content.addView(e,p);return e;}
    private void notice(String s,boolean error){if(message!=null)message.setText(s);else{message=txt(s,12,error?0xFFB3261E:GREEN,false);content.addView(message);}}
    private void showWelcome(){
        role="customer";frame("YOUR VISION CARE, IN YOUR HAND");heading("Welcome to LUMIVISION","Optometry-led care, appointments and patient records.");
        LinearLayout hero=column();hero.setPadding(dp(18),dp(20),dp(18),dp(20));hero.setBackground(bg(GREEN,GOLD,22));hero.addView(txt("SEE CLEARLY. FEEL CONFIDENT.",11,0xFFE8D6A7,true));space(hero,8);hero.addView(txt("Your eye care,\none trusted place.",25,WHITE,true));hero.addView(txt("Book visits and access your LUMIVISION account securely.",13,0xFFE8EDE7,false));card(content,hero,GOLD);
        action("Patient sign in",true,()->showLogin(false));action("Create patient account",false,()->showRegister());action("Clinic admin sign in",false,()->showLogin(true));
        content.addView(txt("Your account connects to the existing LUMIVISION clinic service.",11,MUTED,false));
    }
    private void showLogin(boolean admin){
        role=admin?"admin":"customer";frame(admin?"CLINIC ADMIN ACCESS":"PATIENT ACCOUNT");heading(admin?"Welcome back":"Patient sign in",admin?"Sign in with your authorised clinic administrator account.":"Access your appointments and clinical records.");
        emailField=field("Email address",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        passwordField=field("Password",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        message=txt("",12,0xFFB3261E,false);content.addView(message);
        action("Forgot password?",false,()->forgotPassword());
        action("Sign in securely",true,()->login(false));action("Back",false,()->showWelcome());
    }

    private void forgotPassword(){
        frame("PASSWORD RECOVERY");heading("Reset your password","We'll email a secure, time-limited reset link if the account exists.");
        EditText email=field("Registered email address",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        message=txt("",12,0xFFB3261E,false);content.addView(message);
        action("Send password reset link",true,()->{String value=email.getText().toString().trim();if(value.isEmpty()){notice("Enter your registered email address.",true);return;}JSONObject x=new JSONObject();try{x.put("email",value);}catch(Exception ignored){}notice("Requesting reset link…",false);io.execute(()->{try{JSONObject r=ApiClient.request(this,"/forgot-password","POST",x);runOnUiThread(()->notice(r.optString("message","Check your email for password reset instructions."),false));}catch(Exception e){runOnUiThread(()->notice(e.getMessage(),true));}});});
        action("Back to sign in",false,()->showLogin(false));
    }

    private void showRegister(){
        role="customer";frame("PATIENT REGISTRATION");heading("Create your account","Use your own email address and a strong password.");
        nameField=field("Full name",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        emailField=field("Email address",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        passwordField=field("Password (minimum 10 characters)",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        message=txt("",12,0xFFB3261E,false);content.addView(message);
        action("Create patient account",true,()->login(true));action("Back to sign in",false,()->showWelcome());
    }
    private void login(boolean register){
        String email=emailField.getText().toString().trim(),pass=passwordField.getText().toString();
        if(email.isEmpty()||pass.isEmpty()){notice("Enter your email and password.",true);return;}
        JSONObject data=new JSONObject();try{data.put("email",email);data.put("password",pass);if(register)data.put("name",nameField.getText().toString().trim());else data.put("login_type",role.equals("admin")?"admin":"patient");}catch(Exception ignored){}
        notice("Connecting securely…",false);String endpoint=register?"/register":"/login";
        io.execute(()->{try{JSONObject r=ApiClient.request(this,endpoint,"POST",data);JSONObject u=r.optJSONObject("user");if(u==null)throw new Exception("The server did not return an account.");applyUser(u);runOnUiThread(()->showDashboard());}catch(Exception e){runOnUiThread(()->notice(e.getMessage(),true));}});
    }
    private void showDashboard(){
        if(role.equals("admin"))showAdminHome();else showPatientHome();
    }
    private void showPatientHome(){
        frame("PATIENT HOME");
        LinearLayout greet=row();greet.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout words=column();
        words.addView(txt("Hello, "+(userName.isEmpty()?"there":userName)+"  👋",23,GREEN,true));
        words.addView(txt("Your vision care is our priority.",13,MUTED,false));
        greet.addView(words,new LinearLayout.LayoutParams(0,-2,1));
        TextView avatar=txt("👤",25,GREEN,true);avatar.setGravity(Gravity.CENTER);
        avatar.setBackground(bg(0xFFECE1C8,GOLD,50));avatar.setPadding(dp(13),dp(10),dp(13),dp(10));
        greet.addView(avatar);content.addView(greet);space(content,12);

        LinearLayout hero=column();hero.setPadding(dp(18),dp(16),dp(18),dp(16));
        hero.setBackground(bg(0xFFFFFEFA,0xFFD8C69D,20));
        hero.addView(txt("COMPREHENSIVE  ·  ACCURATE  ·  PERSONALISED",10,0xFF94743B,true));
        space(hero,7);
        hero.addView(txt("Book your eye check-up",22,GREEN,true));
        space(hero,4);
        hero.addView(txt("A thoughtful vision assessment by an optometrist.",14,MUTED,false));
        space(hero,12);
        TextView go=txt("BOOK APPOINTMENT   →",14,DEEP,true);go.setGravity(Gravity.CENTER);
        go.setPadding(dp(12),dp(13),dp(12),dp(13));go.setBackground(bg(0xFFE8D6A7,0,12));
        hero.addView(go);go.setOnClickListener(v->showBooking());card(content,hero,GOLD);

        LinearLayout store=column();store.setPadding(dp(17),dp(16),dp(17),dp(16));
        store.setBackground(bg(0xFFECE3CF,GOLD,18));
        LinearLayout storeTop=row();storeTop.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout storeWords=column();
        storeWords.addView(txt("LUMIVISION OPTICAL STORE",11,0xFF80622F,true));
        space(storeWords,4);
        storeWords.addView(txt("Find your perfect eyewear",19,GREEN,true));
        space(storeWords,3);
        storeWords.addView(txt("Explore frames and eyewear styles.",13,INK,false));
        storeTop.addView(storeWords,new LinearLayout.LayoutParams(0,-2,1));
        TextView storeIcon=txt("◉",34,GREEN,true);storeIcon.setGravity(Gravity.CENTER);
        storeIcon.setBackground(bg(0xFFFFFCF5,0xFFD8C69D,16));
        storeIcon.setPadding(dp(13),dp(12),dp(13),dp(12));storeTop.addView(storeIcon);
        store.addView(storeTop);space(store,12);
        TextView shop=txt("EXPLORE OPTICAL STORE   →",13,DEEP,true);shop.setGravity(Gravity.CENTER);
        shop.setPadding(dp(12),dp(13),dp(12),dp(13));shop.setBackground(bg(0xFFE8D6A7,0,12));
        store.addView(shop);store.setOnClickListener(v->startActivity(new Intent(this,StoreActivity.class)));
        card(content,store,GOLD);space(content,10);

        heading("Your LUMIVISION","Everything you need, close at hand.");
        String[][] tiles={{"▤","My appointments"},{"Rx","Prescriptions & records"},{"♡","Vision care services"}};
        for(int i=0;i<tiles.length;i+=2){
            LinearLayout rr=row();
            for(int j=i;j<Math.min(i+2,tiles.length);j++){
                final int ix=j;LinearLayout tile=column();tile.setGravity(Gravity.CENTER);
                tile.setPadding(dp(10),dp(15),dp(10),dp(15));tile.setBackground(bg(WHITE,0xFFE4D9C4,16));
                TextView symbol=txt(tiles[j][0],22,GREEN,true);symbol.setGravity(Gravity.CENTER);tile.addView(symbol);
                space(tile,5);TextView label=txt(tiles[j][1],12,INK,true);label.setGravity(Gravity.CENTER);tile.addView(label);
                LinearLayout.LayoutParams tp=new LinearLayout.LayoutParams(0,-2,1);tp.setMargins(dp(4),0,dp(4),0);
                rr.addView(tile,tp);
                tile.setOnClickListener(v->{if(ix==0)loadAppointments(false);else if(ix==1)loadRecords();else startActivity(new Intent(this,ClinicInfoActivity.class));});
            }
            content.addView(rr);space(content,8);
        }
        LinearLayout next=column();next.setPadding(dp(2),0,dp(2),0);
        next.addView(txt("◷  NEXT APPOINTMENT",14,GREEN,true));
        space(next,5);TextView status=txt("Loading your appointment…",14,MUTED,false);next.addView(status);
        card(content,next,0xFFE4D9C4);
        io.execute(()->{try{
            JSONObject r=ApiClient.request(this,"/appointments","GET",null);JSONArray a=r.optJSONArray("appointments");
            runOnUiThread(()->{
                String upcoming="No upcoming appointment";
                if(a!=null)for(int i=0;i<a.length();i++){
                    JSONObject ap=a.optJSONObject(i);
                    if(ap!=null&&!"cancelled".equalsIgnoreCase(ap.optString("status"))){
                        String date=ap.optString("preferred_date"),time=ap.optString("preferred_time");
                        try{Date parsed=new SimpleDateFormat("yyyy-MM-dd",Locale.US).parse(date);if(parsed!=null)date=new SimpleDateFormat("dd MMM yyyy",Locale.US).format(parsed);}catch(Exception ignored){}
                        try{Date parsed=new SimpleDateFormat("HH:mm",Locale.US).parse(time);if(parsed!=null)time=new SimpleDateFormat("h:mm a",Locale.US).format(parsed);}catch(Exception ignored){}
                        upcoming=date+"  ·  "+time+"\n"+ap.optString("service")+"  ·  "+ap.optString("status");break;
                    }
                }
                status.setText(upcoming);
            });
        }catch(Exception e){runOnUiThread(()->status.setText("Appointment information is temporarily unavailable."));}});
        action("Orders, invoices & rewards",false,()->startActivity(new Intent(this,PatientAccountActivity.class)));
        action("Clinic services, contact & support",false,()->startActivity(new Intent(this,ClinicInfoActivity.class)));
        action("Eyewear catalogue & shopping bag",true,()->startActivity(new Intent(this,StoreActivity.class)));
        action("My profile",false,()->showProfile());
    }
    private void showAdminHome(){
        frame("CLINIC ADMINISTRATION");
        LinearLayout greet=column();greet.addView(txt("Welcome, "+(userName.isEmpty()?"Admin":userName),23,GREEN,true));greet.addView(txt("Clinic operations · LUMIVISION Kakatpur",13,MUTED,false));content.addView(greet);space(content,12);
        LinearLayout hero=column();hero.setPadding(dp(17),dp(18),dp(17),dp(18));hero.setBackground(bg(GREEN,GOLD,20));hero.addView(txt("ADMINISTRATOR WORKSPACE",10,0xFFE8D6A7,true));space(hero,5);hero.addView(txt("Manage care with confidence.",21,WHITE,true));hero.addView(txt("Appointments, patient directory and clinical records.",12,0xFFEAF0E9,false));card(content,hero,GOLD);
        heading("Clinic management","Choose an area to manage.");
        action("Open complete native admin workspace",true,()->startActivity(new Intent(this,AdminWorkspaceActivity.class)));
        adminTile("▤","Appointments","Review requests and update appointment status",()->loadAppointments(true));
        adminTile("♙","Patient directory","Find patients and open their clinical timeline",()->loadPatients());
        adminTile("Rx","Clinical records","Search a patient and view saved prescriptions",()->loadPatients());
        adminTile("▣","Clinic website","Open the existing clinic website",()->openWebsite("/"));
        action("Refresh dashboard",true,()->showAdminHome());action("My profile",false,()->showProfile());
    }
    private void adminTile(String icon,String title,String desc,Runnable run){LinearLayout c=column();LinearLayout r=row();r.addView(txt(icon,22,GOLD,true));LinearLayout t=column();t.setPadding(dp(12),0,0,0);t.addView(txt(title,15,GREEN,true));t.addView(txt(desc,11,MUTED,false));r.addView(t,new LinearLayout.LayoutParams(0,-2,1));r.addView(txt("›",26,GOLD,true));c.addView(r);card(content,c,0xFFE4D9C4);c.setOnClickListener(v->run.run());}
    private void openWebsite(String path){try{startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW,android.net.Uri.parse("https://lumivision.in"+path)));}catch(Exception ignored){}}
    private void showBooking(){
        frame("BOOK APPOINTMENT");heading("Book your eye check-up","Select a service, date and available clinic time.");
        serviceSpinner=new Spinner(this);String[] services={"Complete Eye Check-up","Paediatric Eye Care","Myopia Control Management","Vision Therapy","Spectacle Consultation","Contact Lens Consultation","ROP Screening"};serviceSpinner.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,services));content.addView(txt("SELECT SERVICE",10,GOLD,true));content.addView(serviceSpinner);
        nameField=field("Patient full name",android.text.InputType.TYPE_CLASS_TEXT);nameField.setText(userName);phoneField=field("Patient mobile number",android.text.InputType.TYPE_CLASS_PHONE);phoneField.setText(userPhone);
        EditText patientEmail=field("Patient email",android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);patientEmail.setText(userEmail);
        ageField=field("Patient age",android.text.InputType.TYPE_CLASS_NUMBER);
        genderSpinner=new Spinner(this);genderSpinner.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Male","Female","Other","Prefer not to say"}));content.addView(txt("GENDER",10,GOLD,true));content.addView(genderSpinner);
        TextView date=txt("Appointment date: "+selectedDate,14,GREEN,true);content.addView(date);
        action("Choose appointment date",false,()->{Calendar c=Calendar.getInstance();new DatePickerDialog(this,(v,y,m,d)->{selectedDate=String.format(Locale.US,"%04d-%02d-%02d",y,m+1,d);date.setText("Appointment date: "+selectedDate);loadSlots();},c.get(Calendar.YEAR),c.get(Calendar.MONTH),c.get(Calendar.DAY_OF_MONTH)).show();});
        timeSpinner=new Spinner(this);timeSpinner.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,new String[]{"Choose date to load available times"}));content.addView(txt("AVAILABLE TIME",10,GOLD,true));content.addView(timeSpinner);
        notesField=field("Additional notes (optional)",0);notesField.setMinLines(2);CheckBox consent=new CheckBox(this);consent.setText("I consent to use these details to manage this appointment.");consent.setTextColor(INK);content.addView(consent);
        message=txt("",12,0xFFB3261E,false);content.addView(message);
        action("Check available times",false,()->loadSlots());
        action("Submit appointment request",true,()->{
            if(!consent.isChecked()){notice("Please provide appointment consent.",true);return;}
            String time=timeSpinner.getSelectedItem()==null?"":timeSpinner.getSelectedItem().toString();
            JSONObject x=new JSONObject();try{x.put("service",serviceSpinner.getSelectedItem().toString());x.put("preferred_date",selectedDate);x.put("preferred_time",time);x.put("patient_name",nameField.getText().toString().trim());x.put("patient_phone",phoneField.getText().toString().trim());x.put("patient_email",patientEmail.getText().toString().trim());x.put("patient_age",Integer.parseInt(ageField.getText().toString()));x.put("patient_gender",genderSpinner.getSelectedItem().toString());x.put("notes",notesField.getText().toString());x.put("consent",true);}catch(Exception e){notice("Complete the patient details and select an available time.",true);return;}
            notice("Submitting appointment request…",false);io.execute(()->{try{JSONObject r=ApiClient.request(this,"/appointments","POST",x);runOnUiThread(()->{new AlertDialog.Builder(this).setTitle("Request received").setMessage("Your appointment request has been received.\nReference: "+r.optString("id")+"\nStatus: requested").setPositiveButton("Continue",(d,w)->showPatientHome()).show();});}catch(Exception e){runOnUiThread(()->notice(e.getMessage(),true));}});
        });
        action("Back to home",false,()->showPatientHome());
    }
    private void loadSlots(){
        if(message!=null)notice("Checking live availability…",false);String date=selectedDate;
        io.execute(()->{try{JSONObject r=ApiClient.request(this,"/appointment-slots?date="+date,"GET",null);JSONArray a=r.optJSONArray("slots");ArrayList<String> times=new ArrayList<>();if(a!=null)for(int i=0;i<a.length();i++){JSONObject s=a.getJSONObject(i);if(s.optBoolean("available"))times.add(s.optString("time"));}runOnUiThread(()->{if(timeSpinner!=null){if(times.isEmpty())times.add("No available times");timeSpinner.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,times));}if(message!=null)notice(times.size()==1&&times.get(0).startsWith("No ")? "No times available. Choose another date.":"Live availability loaded.",false);});}catch(Exception e){runOnUiThread(()->notice(e.getMessage(),true));}});
    }
    private void loadAppointments(boolean admin){
        frame(admin?"APPOINTMENT MANAGEMENT":"MY APPOINTMENTS");heading(admin?"Appointment management":"Your appointments",admin?"Review patient requests and update their status.":"Your appointment history from LUMIVISION.");
        message=txt("Loading appointments…",12,MUTED,false);content.addView(message);
        io.execute(()->{try{JSONObject r=ApiClient.request(this,"/appointments","GET",null);JSONArray a=r.optJSONArray("appointments");runOnUiThread(()->renderAppointments(a,admin));}catch(Exception e){runOnUiThread(()->notice(e.getMessage(),true));}});
    }
    private void renderAppointments(JSONArray a,boolean admin){
        content.removeAllViews();heading(admin?"Appointment management":"Your appointments",admin?"Live clinic appointment records.":"Your appointment history.");latestAppointments=a==null?new JSONArray():a;
        if(latestAppointments.length()==0)content.addView(txt("No appointments found.",14,MUTED,false));
        for(int i=0;i<latestAppointments.length();i++){JSONObject ap=latestAppointments.optJSONObject(i);if(ap==null)continue;LinearLayout c=column();c.addView(txt(admin?ap.optString("name",ap.optString("patient_name","Patient")):ap.optString("service","Eye care"),15,GREEN,true));c.addView(txt(ap.optString("service","")+"\n"+ap.optString("preferred_date","")+"  ·  "+ap.optString("preferred_time","")+"\nStatus: "+ap.optString("status","requested"),12,MUTED,false));if(admin){Spinner st=new Spinner(this);String[] statuses={"requested","confirmed","completed","cancelled"};st.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,statuses));int ix=Arrays.asList(statuses).indexOf(ap.optString("status","requested"));st.setSelection(Math.max(0,ix));c.addView(st);TextView save=txt("UPDATE STATUS",12,GREEN,true);save.setGravity(Gravity.CENTER);save.setPadding(dp(10),dp(10),dp(10),dp(10));save.setBackground(bg(CREAM,GOLD,10));c.addView(save);String id=ap.optString("id");save.setOnClickListener(v->{JSONObject x=new JSONObject();try{x.put("id",id);x.put("status",st.getSelectedItem().toString());}catch(Exception ignored){}io.execute(()->{try{ApiClient.request(this,"/admin/appointment-status","PATCH",x);runOnUiThread(()->loadAppointments(true));}catch(Exception e){runOnUiThread(()->dialogError(e.getMessage()));}});});}card(content,c,0xFFE4D9C4);}
        action("Refresh",false,()->loadAppointments(admin));
    }
    private void loadRecords(){
        frame("PRESCRIPTIONS & RECORDS");heading("Your clinical records","Encrypted records shared with your LUMIVISION patient account.");
        message=txt("Loading records…",12,MUTED,false);content.addView(message);
        io.execute(()->{try{JSONObject r=ApiClient.request(this,"/patient-records","GET",null);JSONArray a=r.optJSONArray("records");runOnUiThread(()->renderRecords(a,false));}catch(Exception e){runOnUiThread(()->notice(e.getMessage(),true));}});
    }
    private void renderRecords(JSONArray a,boolean admin){
        content.removeAllViews();heading(admin?"Patient clinical records":"Prescriptions & records","Clinical information returned by the existing secure records service.");
        if(a==null||a.length()==0)content.addView(txt("No clinical records are available yet.",14,MUTED,false));
        else for(int i=0;i<a.length();i++){JSONObject rec=a.optJSONObject(i);if(rec==null)continue;LinearLayout cardBody=column();cardBody.addView(txt(rec.optString("record_type","Clinical record").replace("_"," ").toUpperCase(Locale.ROOT),14,GREEN,true));cardBody.addView(txt("Date: "+rec.optString("record_date",""),12,MUTED,false));cardBody.addView(txt("OD: "+rec.optString("od_sph","—")+" / "+rec.optString("od_cyl","—")+" × "+rec.optString("od_axis","—"),12,INK,false));cardBody.addView(txt("OS: "+rec.optString("os_sph","—")+" / "+rec.optString("os_cyl","—")+" × "+rec.optString("os_axis","—"),12,INK,false));cardBody.addView(txt("ADD: "+rec.optString("add","—")+" · PD: "+rec.optString("pd","—"),11,MUTED,false));cardBody.addView(txt("VA OD/OS: "+rec.optString("visual_acuity_od","—")+" / "+rec.optString("visual_acuity_os","—")+" · IOP: "+rec.optString("iop_od","—")+" / "+rec.optString("iop_os","—"),11,MUTED,false));cardBody.addView(txt("Assessment: "+rec.optString("assessment","—"),12,MUTED,false));cardBody.addView(txt("Plan: "+rec.optString("plan","—"),12,MUTED,false));TextView export=txt("SAVE PRESCRIPTION / EXAM PDF  ↓",11,GREEN,true);export.setPadding(dp(8),dp(9),dp(8),dp(9));export.setBackground(bg(0xFFF8F3E7,GOLD,10));cardBody.addView(export);export.setOnClickListener(v->exportClinicalRecord(rec));card(content,cardBody,0xFFE4D9C4);}
    }
    private void exportClinicalRecord(JSONObject rec){
        java.util.ArrayList<String> lines=new java.util.ArrayList<>();lines.add("Record type: "+rec.optString("record_type"));lines.add("Examination date: "+rec.optString("record_date"));lines.add("Practitioner: "+rec.optString("practitioner_name",""));lines.add("Registration: "+rec.optString("practitioner_registration",""));lines.add("");lines.add("SPECTACLE PRESCRIPTION");lines.add("OD: SPH "+rec.optString("od_sph")+" | CYL "+rec.optString("od_cyl")+" | AXIS "+rec.optString("od_axis"));lines.add("OS: SPH "+rec.optString("os_sph")+" | CYL "+rec.optString("os_cyl")+" | AXIS "+rec.optString("os_axis"));lines.add("ADD: "+rec.optString("add")+" | PD: "+rec.optString("pd"));lines.add("");lines.add("VISUAL ACUITY / IOP");lines.add("VA OD/OS: "+rec.optString("visual_acuity_od")+" / "+rec.optString("visual_acuity_os"));lines.add("IOP OD/OS: "+rec.optString("iop_od")+" / "+rec.optString("iop_os"));lines.add("");lines.add("ANTERIOR SEGMENT: "+rec.optString("anterior_segment"));lines.add("POSTERIOR SEGMENT: "+rec.optString("posterior_segment"));lines.add("ASSESSMENT: "+rec.optString("assessment"));lines.add("PLAN: "+rec.optString("plan"));lines.add("REFERRAL: "+rec.optString("referral"));lines.add("CLINICAL NOTES: "+rec.optString("clinical_notes"));pendingPdfTitle="LUMIVISION-"+rec.optString("record_type")+"-"+rec.optString("record_date");pendingPdfLines=lines;Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT);save.addCategory(Intent.CATEGORY_OPENABLE);save.setType("application/pdf");save.putExtra(Intent.EXTRA_TITLE,pendingPdfTitle.replaceAll("[^A-Za-z0-9._-]","_")+".pdf");startActivityForResult(save,903);
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){super.onActivityResult(requestCode,resultCode,data);if(requestCode==903&&resultCode==RESULT_OK&&data!=null&&data.getData()!=null){Uri uri=data.getData();io.execute(()->{try{ClinicPdf.write(this,uri,pendingPdfTitle,pendingPdfLines);runOnUiThread(()->dialogError("PDF saved successfully."));}catch(Exception e){runOnUiThread(()->dialogError(e.getMessage()));}});}}
    private void loadPatients(){
        frame("PATIENT DIRECTORY");heading("Patient directory","Search existing patient accounts. Patient records remain in the clinic database.");
        EditText search=field("Search by name, email or phone",android.text.InputType.TYPE_CLASS_TEXT);action("Search patients",true,()->fetchPatients(search.getText().toString().trim()));fetchPatients("");
    }
    private void fetchPatients(String q){
        try{String encoded=URLEncoder.encode(q,"UTF-8");io.execute(()->{try{JSONObject r=ApiClient.request(this,"/admin/patients?q="+encoded,"GET",null);JSONArray a=r.optJSONArray("patients");runOnUiThread(()->renderPatients(a));}catch(Exception e){runOnUiThread(()->notice(e.getMessage(),true));}});}catch(Exception ignored){}
    }
    private void renderPatients(JSONArray a){
        if(a==null||a.length()==0){content.addView(txt("No patient accounts found.",13,MUTED,false));return;}
        for(int i=0;i<a.length();i++){JSONObject p=a.optJSONObject(i);if(p==null)continue;LinearLayout c=column();c.addView(txt(p.optString("name","Patient"),15,GREEN,true));c.addView(txt(p.optString("email","")+"\n"+p.optString("phone","")+"\nAppointments: "+p.optInt("appointment_count")+"  ·  Records: "+p.optInt("record_count"),12,MUTED,false));TextView open=txt("OPEN PATIENT TIMELINE  →",11,GOLD,true);c.addView(open);String email=p.optString("email");open.setOnClickListener(v->loadPatientTimeline(email));card(content,c,0xFFE4D9C4);}
    }
    private void loadPatientTimeline(String email){
        selectedPatientEmail=email;frame("PATIENT TIMELINE");heading("Patient timeline",email);
        message=txt("Loading patient information…",12,MUTED,false);content.addView(message);
        try{String encoded=URLEncoder.encode(email,"UTF-8");io.execute(()->{try{JSONObject r=ApiClient.request(this,"/admin/patient-timeline?email="+encoded,"GET",null);runOnUiThread(()->renderTimeline(r));}catch(Exception e){runOnUiThread(()->notice(e.getMessage(),true));}});}catch(Exception ignored){}
    }
    private void renderTimeline(JSONObject r){
        content.removeAllViews();JSONObject p=r.optJSONObject("patient");heading(p==null?"Patient details":p.optString("name","Patient"),p==null?selectedPatientEmail:p.optString("email",""));
        if(p!=null)content.addView(txt("Phone: "+p.optString("phone","—"),13,MUTED,false));
        JSONArray aps=r.optJSONArray("appointments");content.addView(txt("APPOINTMENTS",12,GOLD,true));
        if(aps!=null)for(int i=0;i<aps.length();i++){JSONObject ap=aps.optJSONObject(i);if(ap!=null)content.addView(txt(ap.optString("service")+" · "+ap.optString("preferred_date")+" · "+ap.optString("status"),12,INK,false));}
        JSONArray rec=r.optJSONArray("records");content.addView(txt("CLINICAL RECORDS",12,GOLD,true));renderRecordCardsInline(rec);
        action("Back to patient directory",false,()->loadPatients());
    }
    private void renderRecordCardsInline(JSONArray a){if(a==null||a.length()==0){content.addView(txt("No clinical records.",12,MUTED,false));return;}for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);if(x!=null){content.addView(txt(x.optString("record_type")+" · "+x.optString("record_date"),13,GREEN,true));content.addView(txt("OD "+x.optString("od_sph")+" / "+x.optString("od_cyl")+"   OS "+x.optString("os_sph")+" / "+x.optString("os_cyl"),12,INK,false));content.addView(txt("Assessment: "+x.optString("assessment","—")+"\nPlan: "+x.optString("plan","—"),12,MUTED,false));space(content,8);}}}
    private void showProfile(){
        frame("MY PROFILE");heading("Profile & account","Your LUMIVISION account information.");
        nameField=field("Full name",android.text.InputType.TYPE_CLASS_TEXT);nameField.setText(userName);
        phoneField=field("Mobile number",android.text.InputType.TYPE_CLASS_PHONE);phoneField.setText(userPhone);
        content.addView(txt("Email: "+userEmail,12,MUTED,false));
        message=txt("",12,GREEN,false);content.addView(message);
        action("Save profile",true,()->{JSONObject x=new JSONObject();try{x.put("name",nameField.getText().toString().trim());x.put("phone",phoneField.getText().toString().trim());}catch(Exception ignored){}io.execute(()->{try{ApiClient.request(this,"/profile","PATCH",x);userName=x.optString("name");userPhone=x.optString("phone");runOnUiThread(()->notice("Profile updated successfully.",false));}catch(Exception e){runOnUiThread(()->notice(e.getMessage(),true));}});});
        action("Sign out",false,()->logout());
    }
    private void dialogError(String s){new AlertDialog.Builder(this).setTitle("LUMIVISION").setMessage(s).setPositiveButton("OK",null).show();}
    private void logout(){io.execute(()->{try{ApiClient.request(this,"/logout","POST",new JSONObject());}catch(Exception ignored){}SessionStore.clear(this);runOnUiThread(()->showWelcome());});}
    @Override public void onBackPressed(){if(role.equals("admin"))showAdminHome();else showPatientHome();}
    @Override protected void onDestroy(){io.shutdown();super.onDestroy();}
}
