import { SynthError, sanitizeText } from '../errors.js';
import { preset } from '../presets.js';
/** The role a reference image carries on the wire. */
export const REFERENCE_IMAGE_ROLE = 'reference_image';
/** Reference images of one request, in submitted order (frames excluded). */
export function referenceImagesOf(req) {
    return (req.images ?? []).filter((img) => img !== null
        && typeof img === 'object'
        && img.role === REFERENCE_IMAGE_ROLE
        && typeof img.dataUri === 'string'
        && img.dataUri !== '');
}
/**
 * Capability preset of one model id, scoped to the speaking protocol. An id
 * that belongs to another protocol (or is unknown) has no capability here,
 * which is exactly the conservative "unproven ⇒ refuse" behavior.
 */
export function referenceCapabilityFor(modelId, protocol) {
    const p = preset(modelId);
    return p && p.protocol === protocol ? p : undefined;
}
/**
 * Validate the reference images of a request against the model capability.
 * Returns them when the model declares support; throws `E_REFERENCE_IMAGES`
 * otherwise (unknown model, undeclared capability, or count above the
 * declared maximum). Callers MUST call this before building any payload.
 */
export function assertReferenceImagesSupported(req, backendId, protocol, capability) {
    const refs = referenceImagesOf(req);
    if (refs.length === 0)
        return refs;
    if (!capability || capability.referenceImages !== true) {
        throw new SynthError('E_REFERENCE_IMAGES', `backend '${backendId}': model '${sanitizeText(req.model)}' does not declare reference-image support on protocol '${protocol}'; reference images are never silently dropped`, backendId);
    }
    const max = capability.maxReferenceImages;
    if (typeof max === 'number' && Number.isFinite(max) && refs.length > max) {
        throw new SynthError('E_REFERENCE_IMAGES', `backend '${backendId}': model '${sanitizeText(req.model)}' accepts at most ${max} reference image(s), got ${refs.length}`, backendId);
    }
    return refs;
}
/**
 * Hard refusal for protocols that have no reference-image wire field at all
 * (openai-images / dashscope / google / sd-cli / task-api / chat / audio).
 * Throws before any network I/O or process spawn.
 */
export function assertNoReferenceImages(req, backendId, protocol) {
    const refs = referenceImagesOf(req);
    if (refs.length === 0)
        return;
    throw new SynthError('E_REFERENCE_IMAGES', `backend '${backendId}': protocol '${protocol}' has no reference-image wire field; ${refs.length} reference image(s) refused instead of being dropped`, backendId);
}
//# sourceMappingURL=reference.js.map