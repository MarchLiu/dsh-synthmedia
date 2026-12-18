/**
 * Reference-image helpers shared by the protocol adapters.
 *
 * A reference image (`role: 'reference_image'`) is NOT a first/last frame: it
 * guides subject/style while prompt/size still drive the output. Only models
 * whose capability preset declares `referenceImages: true` may receive one.
 *
 * The invariant enforced here is "never silently drop": an adapter either
 * maps the reference image onto its own documented wire field, or it throws
 * `E_REFERENCE_IMAGES` BEFORE any network I/O. There is no third path.
 * @module
 */
import type { FrameImage, GenerationRequest, ModelCapabilitySpec, ProtocolKind } from '../types.js';
/** The role a reference image carries on the wire. */
export declare const REFERENCE_IMAGE_ROLE: "reference_image";
/** Reference images of one request, in submitted order (frames excluded). */
export declare function referenceImagesOf(req: GenerationRequest): FrameImage[];
/**
 * Capability preset of one model id, scoped to the speaking protocol. An id
 * that belongs to another protocol (or is unknown) has no capability here,
 * which is exactly the conservative "unproven ⇒ refuse" behavior.
 */
export declare function referenceCapabilityFor(modelId: string, protocol: ProtocolKind): ModelCapabilitySpec | undefined;
/**
 * Validate the reference images of a request against the model capability.
 * Returns them when the model declares support; throws `E_REFERENCE_IMAGES`
 * otherwise (unknown model, undeclared capability, or count above the
 * declared maximum). Callers MUST call this before building any payload.
 */
export declare function assertReferenceImagesSupported(req: GenerationRequest, backendId: string, protocol: ProtocolKind, capability?: ModelCapabilitySpec): FrameImage[];
/**
 * Hard refusal for protocols that have no reference-image wire field at all
 * (openai-images / dashscope / google / sd-cli / task-api / chat / audio).
 * Throws before any network I/O or process spawn.
 */
export declare function assertNoReferenceImages(req: GenerationRequest, backendId: string, protocol: string): void;
