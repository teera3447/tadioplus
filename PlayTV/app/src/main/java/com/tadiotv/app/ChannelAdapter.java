package com.tadiotv.app;

import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.DiffUtil;
import androidx.recyclerview.widget.RecyclerView;

import java.util.ArrayList;
import java.util.List;

/** ตารางช่อง (ใช้ DiffUtil อัปเดตเฉพาะช่องที่เปลี่ยน + ลดการสร้าง Drawable ซ้ำ) */
public class ChannelAdapter extends RecyclerView.Adapter<ChannelAdapter.VH> {

    public interface OnChannelClick {
        void onClick(Channel channel);
    }

    private static final int[] PALETTE = {
            Color.parseColor("#F26F21"),
            Color.parseColor("#E53935"),
            Color.parseColor("#1E88E5"),
            Color.parseColor("#43A047"),
            Color.parseColor("#6A1B9A"),
            Color.parseColor("#00897B"),
            Color.parseColor("#FB8C00"),
            Color.parseColor("#3949AB"),
            Color.parseColor("#D81B60"),
            Color.parseColor("#5E35B1")
    };
    private static final int COLOR_UNPLAYABLE = Color.parseColor("#B00020");
    private static final int COLOR_NORMAL = Color.parseColor("#333333");

    private final List<Channel> data = new ArrayList<Channel>();
    private OnChannelClick listener;
    private String selectedKey = "";

    public void setListener(OnChannelClick listener) {
        this.listener = listener;
    }

    public void setData(final List<Channel> newList) {
        final List<Channel> oldList = new ArrayList<Channel>(data);
        DiffUtil.DiffResult diff = DiffUtil.calculateDiff(new DiffUtil.Callback() {
            @Override
            public int getOldListSize() {
                return oldList.size();
            }

            @Override
            public int getNewListSize() {
                return newList.size();
            }

            @Override
            public boolean areItemsTheSame(int oldPos, int newPos) {
                return oldList.get(oldPos).key().equals(newList.get(newPos).key());
            }

            @Override
            public boolean areContentsTheSame(int oldPos, int newPos) {
                Channel a = oldList.get(oldPos);
                Channel b = newList.get(newPos);
                return a.name.equals(b.name)
                        && a.chno.equals(b.chno)
                        && a.logo.equals(b.logo)
                        && a.playable() == b.playable();
            }
        });
        data.clear();
        data.addAll(newList);
        diff.dispatchUpdatesTo(this);
    }

    public void setSelectedKey(String key) {
        String old = selectedKey;
        this.selectedKey = key == null ? "" : key;
        if (old.equals(selectedKey)) {
            return;
        }
        for (int i = 0; i < data.size(); i++) {
            String k = data.get(i).key();
            if (k.equals(old) || k.equals(selectedKey)) {
                notifyItemChanged(i);
            }
        }
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_channel, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH holder, int position) {
        final Channel c = data.get(position);
        Context ctx = holder.itemView.getContext();

        holder.tvName.setText(c.name);
        holder.tvChno.setText(c.chno.length() > 0 ? ctx.getString(R.string.ch_no, c.chno) : c.group);
        holder.tvFallback.setText(initial(c.name));

        Drawable bg = holder.tvFallback.getBackground();
        if (bg instanceof GradientDrawable) {
            ((GradientDrawable) bg).setColor(colorOf(c.name));
        }

        holder.tvName.setTextColor(c.playable() ? COLOR_NORMAL : COLOR_UNPLAYABLE);

        LogoLoader.load(ctx, holder.ivLogo, holder.tvFallback, c.logo);

        holder.itemView.setBackgroundResource(
                c.key().equals(selectedKey) ? R.drawable.bg_card_selected : R.drawable.bg_card);

        holder.itemView.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (listener != null) {
                    listener.onClick(c);
                }
            }
        });
    }

    @Override
    public int getItemCount() {
        return data.size();
    }

    private static String initial(String name) {
        if (name == null || name.trim().length() == 0) {
            return "?";
        }
        return name.trim().substring(0, 1);
    }

    private static int colorOf(String name) {
        if (name == null) {
            return PALETTE[0];
        }
        int h = 0;
        for (int i = 0; i < name.length(); i++) {
            h = h * 31 + name.charAt(i);
        }
        return PALETTE[Math.abs(h) % PALETTE.length];
    }

    static class VH extends RecyclerView.ViewHolder {
        final ImageView ivLogo;
        final TextView tvFallback;
        final TextView tvName;
        final TextView tvChno;

        VH(View itemView) {
            super(itemView);
            ivLogo = itemView.findViewById(R.id.ivLogo);
            tvFallback = itemView.findViewById(R.id.tvFallback);
            tvName = itemView.findViewById(R.id.tvName);
            tvChno = itemView.findViewById(R.id.tvChno);
        }
    }
}
