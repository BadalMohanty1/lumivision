package in.lumivision.app;

import android.content.Context;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;

public final class ApiClient {
    private static final String BASE="https://lumivision.in/api";
    private ApiClient(){}
    public static JSONObject request(Context context,String path,String method,JSONObject body)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL(BASE+path).openConnection();
        c.setRequestMethod(method);c.setConnectTimeout(15000);c.setReadTimeout(20000);c.setUseCaches(false);
        c.setRequestProperty("Accept","application/json");
        // Match the production origin required by the existing same-origin CSRF guard.
        c.setRequestProperty("Origin","https://lumivision.in");
        String cookie=SessionStore.get(context);if(cookie!=null&&!cookie.isEmpty())c.setRequestProperty("Cookie",cookie);
        if(body!=null){c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json; charset=utf-8");try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}}
        int status=c.getResponseCode();String set=c.getHeaderField("Set-Cookie");
        if(set!=null&&set.startsWith("lv_session=")){String value=set.split(";",2)[0];if(value.endsWith("="))SessionStore.clear(context);else SessionStore.save(context,value);}
        InputStream in=status>=400?c.getErrorStream():c.getInputStream();StringBuilder sb=new StringBuilder();
        if(in!=null)try(BufferedReader br=new BufferedReader(new InputStreamReader(in,StandardCharsets.UTF_8))){String line;while((line=br.readLine())!=null)sb.append(line);}
        c.disconnect();JSONObject result;try{result=new JSONObject(sb.toString());}catch(Exception e){throw new IOException("The clinic server returned an unexpected response.");}
        if(status<200||status>=300)throw new IOException(result.optString("error","Request failed ("+status+")."));
        return result;
    }
}
