package com.tadiotv.app;

import android.net.Uri;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.google.android.exoplayer2.C;
import com.google.android.exoplayer2.PlaybackException;
import com.google.android.exoplayer2.upstream.BaseDataSource;
import com.google.android.exoplayer2.upstream.DataSpec;
import com.google.android.exoplayer2.upstream.HttpDataSource;

import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import okhttp3.Call;
import okhttp3.Headers;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * HttpDataSource ที่ใช้ OkHttp 3.12.x (รองรับ Android 4.2 / minSdk 17)
 * เพื่อเปิดใช้ HTTP/2 และ ConnectionPool ลดอาการกระตุกของสตรีมวิทยุ .m3u8
 */
public class OkHttp3DataSource extends BaseDataSource implements HttpDataSource {

    public static final class Factory implements HttpDataSource.Factory {
        private final Call.Factory callFactory;
        private final RequestProperties defaultRequestProperties = new RequestProperties();
        @Nullable
        private String userAgent;

        public Factory(@NonNull Call.Factory callFactory) {
            this.callFactory = callFactory;
        }

        public Factory setUserAgent(@Nullable String userAgent) {
            this.userAgent = userAgent;
            return this;
        }

        @NonNull
        @Override
        public Factory setDefaultRequestProperties(@NonNull Map<String, String> defaultRequestProperties) {
            this.defaultRequestProperties.clearAndSet(defaultRequestProperties);
            return this;
        }

        @NonNull
        @Override
        public OkHttp3DataSource createDataSource() {
            return new OkHttp3DataSource(callFactory, userAgent, defaultRequestProperties);
        }
    }

    private final Call.Factory callFactory;
    private final RequestProperties requestProperties = new RequestProperties();
    @Nullable
    private final RequestProperties defaultRequestProperties;
    @Nullable
    private final String userAgent;

    @Nullable
    private DataSpec dataSpec;
    @Nullable
    private Response response;
    @Nullable
    private InputStream responseByteStream;
    private boolean opened;
    private long bytesToRead;
    private long bytesRead;

    private OkHttp3DataSource(
            @NonNull Call.Factory callFactory,
            @Nullable String userAgent,
            @Nullable RequestProperties defaultRequestProperties) {
        super(/* isNetwork= */ true);
        this.callFactory = callFactory;
        this.userAgent = userAgent;
        this.defaultRequestProperties = defaultRequestProperties;
    }

    @Nullable
    @Override
    public Uri getUri() {
        return response == null ? null : Uri.parse(response.request().url().toString());
    }

    @Override
    public int getResponseCode() {
        return response == null ? -1 : response.code();
    }

    @NonNull
    @Override
    public Map<String, List<String>> getResponseHeaders() {
        return response == null ? Collections.<String, List<String>>emptyMap() : response.headers().toMultimap();
    }

    @Override
    public void setRequestProperty(@NonNull String name, @NonNull String value) {
        requestProperties.set(name, value);
    }

    @Override
    public void clearRequestProperty(@NonNull String name) {
        requestProperties.remove(name);
    }

    @Override
    public void clearAllRequestProperties() {
        requestProperties.clear();
    }

    @Override
    public long open(@NonNull DataSpec dataSpec) throws HttpDataSourceException {
        this.dataSpec = dataSpec;
        this.bytesRead = 0;
        this.bytesToRead = 0;
        transferInitializing(dataSpec);

        Request.Builder builder = new Request.Builder().url(dataSpec.uri.toString());
        Map<String, String> headers = new HashMap<String, String>();
        if (defaultRequestProperties != null) {
            headers.putAll(defaultRequestProperties.getSnapshot());
        }
        headers.putAll(requestProperties.getSnapshot());
        headers.putAll(dataSpec.httpRequestHeaders);
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            builder.header(entry.getKey(), entry.getValue());
        }
        if (userAgent != null && !headers.containsKey("User-Agent")) {
            builder.header("User-Agent", userAgent);
        }
        if (dataSpec.position != 0 || dataSpec.length != C.LENGTH_UNSET) {
            String range = "bytes=" + dataSpec.position + "-";
            if (dataSpec.length != C.LENGTH_UNSET) {
                range += (dataSpec.position + dataSpec.length - 1);
            }
            builder.header("Range", range);
        }

        Response response;
        try {
            response = callFactory.newCall(builder.build()).execute();
            this.response = response;
        } catch (IOException e) {
            throw HttpDataSourceException.createForIOException(
                    e, dataSpec, HttpDataSourceException.TYPE_OPEN);
        }

        int code = response.code();
        ResponseBody body = response.body();
        if (!response.isSuccessful()) {
            Map<String, List<String>> respHeaders = response.headers().toMultimap();
            closeConnectionQuietly();
            throw new InvalidResponseCodeException(
                    code,
                    response.message(),
                    null,
                    respHeaders,
                    dataSpec,
                    new byte[0]);
        }

        if (body == null) {
            closeConnectionQuietly();
            throw new HttpDataSourceException(
                    "Empty response body",
                    dataSpec,
                    PlaybackException.ERROR_CODE_IO_UNSPECIFIED,
                    HttpDataSourceException.TYPE_OPEN);
        }

        responseByteStream = body.byteStream();
        long contentLength = body.contentLength();
        bytesToRead = dataSpec.length != C.LENGTH_UNSET
                ? dataSpec.length
                : (contentLength != -1 ? contentLength : C.LENGTH_UNSET);

        opened = true;
        transferStarted(dataSpec);
        return bytesToRead;
    }

    @Override
    public int read(@NonNull byte[] buffer, int offset, int length) throws HttpDataSourceException {
        if (length == 0) {
            return 0;
        }
        try {
            if (bytesToRead != C.LENGTH_UNSET) {
                long bytesRemaining = bytesToRead - bytesRead;
                if (bytesRemaining == 0) {
                    return C.RESULT_END_OF_INPUT;
                }
                length = (int) Math.min(length, bytesRemaining);
            }
            if (responseByteStream == null) {
                return C.RESULT_END_OF_INPUT;
            }
            int read = responseByteStream.read(buffer, offset, length);
            if (read == -1) {
                if (bytesToRead != C.LENGTH_UNSET) {
                    throw new EOFException();
                }
                return C.RESULT_END_OF_INPUT;
            }
            bytesRead += read;
            bytesTransferred(read);
            return read;
        } catch (IOException e) {
            throw HttpDataSourceException.createForIOException(
                    e, dataSpec, HttpDataSourceException.TYPE_READ);
        }
    }

    @Override
    public void close() throws HttpDataSourceException {
        if (opened) {
            opened = false;
            transferEnded();
            closeConnectionQuietly();
        }
        dataSpec = null;
    }

    private void closeConnectionQuietly() {
        if (response != null) {
            response.close();
            response = null;
        }
        responseByteStream = null;
    }
}
