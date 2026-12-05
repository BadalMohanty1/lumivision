package in.lumivision.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;
import android.net.Uri;
import java.io.OutputStream;
import java.util.List;

public final class ClinicPdf {
 private ClinicPdf(){}
 public static void write(Context context,Uri destination,String title,List<String> lines)throws Exception{
  PdfDocument pdf=new PdfDocument();Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);int pageNumber=1;PdfDocument.Page page=null;Canvas canvas=null;int y=0;
  try{
   page=pdf.startPage(new PdfDocument.PageInfo.Builder(595,842,pageNumber).create());canvas=page.getCanvas();y=58;
   paint.setColor(0xFF07372B);paint.setTypeface(Typeface.create(Typeface.SERIF,Typeface.BOLD));paint.setTextSize(22);canvas.drawText("LUMIVISION",42,y,paint);y+=26;
   paint.setColor(0xFFB58B43);paint.setTypeface(Typeface.create(Typeface.DEFAULT,Typeface.BOLD));paint.setTextSize(10);canvas.drawText("EYE & VISION CARE  ·  KAKATPUR, ODISHA",42,y,paint);y+=32;
   paint.setColor(0xFF173331);paint.setTextSize(18);canvas.drawText(title,42,y,paint);y+=28;
   paint.setColor(0xFF263B34);paint.setTypeface(Typeface.create(Typeface.DEFAULT,Typeface.NORMAL));paint.setTextSize(11);
   for(String raw:lines){String value=raw==null?"":raw;int max=88;for(int i=0;i<value.length();i+=max){if(y>785){pdf.finishPage(page);pageNumber++;page=pdf.startPage(new PdfDocument.PageInfo.Builder(595,842,pageNumber).create());canvas=page.getCanvas();y=55;}String part=value.substring(i,Math.min(value.length(),i+max));canvas.drawText(part,42,y,paint);y+=17;}}
   if(y>785){pdf.finishPage(page);pageNumber++;page=pdf.startPage(new PdfDocument.PageInfo.Builder(595,842,pageNumber).create());canvas=page.getCanvas();y=55;}
   paint.setColor(0xFF77847C);paint.setTextSize(9);canvas.drawText("Generated from the LUMIVISION app. Keep this document private.",42,810,paint);
   pdf.finishPage(page);page=null;
   try(OutputStream out=context.getContentResolver().openOutputStream(destination)){if(out==null)throw new IllegalStateException("Could not open the selected file location.");pdf.writeTo(out);}
  }finally{pdf.close();}
 }
}
