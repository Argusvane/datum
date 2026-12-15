package com.argusvane.datum.pdf;

import java.io.IOException;
import java.util.Arrays;
import org.bouncycastle.asn1.ASN1Encodable;
import org.bouncycastle.asn1.ASN1EncodableVector;
import org.bouncycastle.asn1.ASN1Encoding;
import org.bouncycastle.asn1.ASN1Integer;
import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.ASN1OctetString;
import org.bouncycastle.asn1.ASN1Primitive;
import org.bouncycastle.asn1.ASN1Sequence;
import org.bouncycastle.asn1.ASN1Set;
import org.bouncycastle.asn1.cms.Attribute;
import org.bouncycastle.asn1.cms.AttributeTable;
import org.bouncycastle.asn1.cms.CMSAttributes;

/**
 * The DER readings the host makes of what the program and a signer hand over, on Bouncy Castle's ASN.1 types. A
 * value is read only when it is the DER encoding of what it says (re-encoding it as DER gives the same bytes),
 * so a BER length, an indefinite form or a mis-sorted SET is refused, as the hand reader this replaces did.
 */
final class Der {

    private Der() {}

    /** The DER shape of an ECDSA-Sig-Value: {@code SEQUENCE { INTEGER r, INTEGER s }}, nothing after it. */
    static boolean isEcdsaSignature(byte[] value) {
        try {
            ASN1Primitive parsed = ASN1Primitive.fromByteArray(value);
            return parsed instanceof ASN1Sequence sequence
                    && sequence.size() == 2
                    && sequence.getObjectAt(0) instanceof ASN1Integer
                    && sequence.getObjectAt(1) instanceof ASN1Integer
                    && Arrays.equals(parsed.getEncoded(ASN1Encoding.DER), value);
        } catch (IOException | RuntimeException e) {
            return false;
        }
    }

    /**
     * The value of the one {@code messageDigest} attribute of DER signed attributes ({@code SET OF Attribute}),
     * its one value an {@code OCTET STRING}; null when the bytes are not that shape (in DER, with the SET
     * sorted as CMS requires), when no attribute or more than one is a {@code messageDigest}, or when it has
     * other than one value.
     */
    static byte[] messageDigest(byte[] attributes) {
        try {
            ASN1Primitive parsed = ASN1Primitive.fromByteArray(attributes);
            if (!(parsed instanceof ASN1Set set) || !Arrays.equals(parsed.getEncoded(ASN1Encoding.DER), attributes)) {
                return null;
            }
            // BC's Attribute does not check the sequence size: each one must be exactly SEQUENCE { OID, SET }.
            for (ASN1Encodable each : set) {
                if (!(each instanceof ASN1Sequence one)
                        || one.size() != 2
                        || !(one.getObjectAt(0) instanceof ASN1ObjectIdentifier)
                        || !(one.getObjectAt(1) instanceof ASN1Set)) {
                    return null;
                }
            }
            ASN1EncodableVector found = new AttributeTable(set).getAll(CMSAttributes.messageDigest);
            if (found.size() != 1) {
                return null;
            }
            ASN1Set values = Attribute.getInstance(found.get(0)).getAttrValues();
            if (values.size() != 1 || !(values.getObjectAt(0) instanceof ASN1OctetString octets)) {
                return null;
            }
            return octets.getOctets();
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }
}
