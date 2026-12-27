package io.github.tejeshdevdas.dayfold;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

/** The launcher receives two fixed actions and no personal information. */
public final class DayfoldWidget extends AppWidgetProvider {
    private static PendingIntent launch(Context context, int id, String page) {
        Intent target = new Intent(Intent.ACTION_VIEW, Uri.parse(page), context, MainActivity.class);
        target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, id, target,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.dayfold_widget);
        view.setOnClickPendingIntent(R.id.today, launch(context, 1, Links.TODAY));
        view.setOnClickPendingIntent(R.id.capture, launch(context, 2, Links.CAPTURE));
        for (int id : ids) manager.updateAppWidget(id, view);
    }
}
