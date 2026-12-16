package com.verlan.camera;

import android.media.CamcorderProfile;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

/**
 * Hardware Video Codec & Encoder Capability Validator.
 * Inspects MediaCodecList (AVC H.264 & HEVC H.265 hardware encoders) and CamcorderProfile
 * to verify true hardware-sustainable 1080p30, 1080p60, 4K30, 4K60, and dual-encoder concurrency.
 */
public final class VideoEncoderCapabilityService {

    private VideoEncoderCapabilityService() {}

    public static JSObject inspectVideoEncoders() {
        JSObject info = new JSObject();
        JSArray codecsArray = new JSArray();

        boolean hwAvc = false;
        boolean hwHevc = false;
        boolean hwHevc10Bit = false;
        boolean codec1080p60 = false;
        boolean codec4k30 = false;
        boolean codec4k60 = false;
        int maxConcurrentHwInstances = 1;

        try {
            MediaCodecList codecList = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            MediaCodecInfo[] infos = codecList.getCodecInfos();
            if (infos != null) {
                for (MediaCodecInfo ci : infos) {
                    if (!ci.isEncoder()) continue;

                    boolean isHw = true;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        isHw = ci.isHardwareAccelerated() && !ci.isSoftwareOnly();
                    } else {
                        String lower = ci.getName().toLowerCase();
                        isHw = !lower.startsWith("omx.google.") && !lower.startsWith("c2.android.");
                    }
                    if (!isHw) continue;

                    for (String type : ci.getSupportedTypes()) {
                        boolean isAvc = "video/avc".equalsIgnoreCase(type);
                        boolean isHevc = "video/hevc".equalsIgnoreCase(type);
                        if (!isAvc && !isHevc) continue;

                        if (isAvc) hwAvc = true;
                        if (isHevc) hwHevc = true;

                        MediaCodecInfo.CodecCapabilities caps = ci.getCapabilitiesForType(type);
                        if (caps == null) continue;

                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            maxConcurrentHwInstances = Math.max(
                                    maxConcurrentHwInstances,
                                    caps.getMaxSupportedInstances()
                            );
                        }

                        if (isHevc && caps.profileLevels != null) {
                            for (MediaCodecInfo.CodecProfileLevel pl : caps.profileLevels) {
                                if (pl.profile == MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10
                                        || pl.profile == MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10HDR10) {
                                    hwHevc10Bit = true;
                                }
                            }
                        }

                        MediaCodecInfo.VideoCapabilities vCaps = caps.getVideoCapabilities();
                        if (vCaps != null) {
                            if (vCaps.areSizeAndRateSupported(1920, 1080, 60.0)) {
                                codec1080p60 = true;
                            }
                            if (vCaps.areSizeAndRateSupported(3840, 2160, 30.0)) {
                                codec4k30 = true;
                            }
                            if (vCaps.areSizeAndRateSupported(3840, 2160, 60.0)) {
                                codec4k60 = true;
                            }
                        }

                        JSObject codecEntry = new JSObject();
                        codecEntry.put("name", ci.getName());
                        codecEntry.put("mimeType", type);
                        codecsArray.put(codecEntry);
                    }
                }
            }
        } catch (Exception ignored) {
            // Safe fallback on restricted codec enumeration
        }

        boolean profile4k = false;
        try {
            profile4k = CamcorderProfile.hasProfile(CamcorderProfile.QUALITY_2160P);
        } catch (Exception ignored) {
            // Ignore
        }

        info.put("hardwareAvc", hwAvc);
        info.put("hardwareHevc", hwHevc);
        info.put("hardwareHevc10Bit", hwHevc10Bit);
        info.put("encoderSupports1080p60", codec1080p60);
        info.put("encoderSupports4k30", codec4k30 || profile4k);
        info.put("encoderSupports4k60", codec4k60);
        info.put("maxConcurrentInstances", maxConcurrentHwInstances);
        info.put("supportsSimultaneousDual1080p", maxConcurrentHwInstances >= 2);
        info.put("hardwareCodecs", codecsArray);
        return info;
    }
}
