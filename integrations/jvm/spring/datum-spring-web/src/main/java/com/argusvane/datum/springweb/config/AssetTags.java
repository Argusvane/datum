package com.argusvane.datum.springweb.config;

import com.argusvane.datum.web.assets.AssetService;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Locale;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;

/**
 * The {@code ETag} of a versioned asset file, one rule for both web stacks: the file's SHA-256 ({@link
 * AssetService#etag}), as a weak tag ({@code W/"..."}) when the request takes a compressed answer. Tomcat compresses
 * no response with a strong tag, since a strong tag promises the same bytes and compression changes them.
 * {@code If-None-Match} compares weakly, so either form earns the 304.
 *
 * <p>A resource handler's tag generator is given the file and not the request, so the resolver, which has both, marks
 * the file.
 */
public final class AssetTags {

    private AssetTags() {}

    /**
     * The file as it was found, marked for a weak tag when {@code acceptEncoding} names a compression.
     *
     * @param acceptEncoding the request's {@code Accept-Encoding}, or null
     */
    public static Resource marked(Resource found, String acceptEncoding) {
        return found instanceof ClassPathResource file && takesCompression(acceptEncoding)
                ? new Compressible(file)
                : found;
    }

    /** The {@code ETag} the registration sends for a file that {@link #marked} returned. */
    public static String of(AssetService service, Resource resource) {
        try {
            String tag = service.etag(resource.getURL());
            return resource instanceof Compressible ? "W/" + tag : tag;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Whether the header names any coding but {@code identity}. */
    private static boolean takesCompression(String acceptEncoding) {
        if (acceptEncoding == null) {
            return false;
        }
        for (String item : acceptEncoding.split(",")) {
            String coding = item.split(";", 2)[0].strip().toLowerCase(Locale.ROOT);
            if (!coding.isEmpty() && !coding.equals("identity")) {
                return true;
            }
        }
        return false;
    }

    /** The same class path file, in an answer the server may compress. */
    private static final class Compressible extends ClassPathResource {

        Compressible(ClassPathResource file) {
            super(file.getPath(), file.getClassLoader());
        }
    }
}
