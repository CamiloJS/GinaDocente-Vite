// src/utils/postEditHelpers.js
// Helpers puros para editar publicaciones del muro y reemplazar adjuntos de forma segura.

export const EDITABLE_WALL_TYPES = ['post', 'task', 'forum'];

const NON_SWITCHABLE_WALL_TYPES = new Set([
    'poll',
    'kahoot',
    'evaluation',
    'slides',
    'review',
    'book3d'
]);

/**
 * Determina si una publicación estándar del muro permite cambiar entre
 * Publicación (post), Tarea (task) y Foro (forum).
 */
export function canSwitchWallPostType(task) {
    if (!task || typeof task !== 'object') return false;
    const rawType = String(task.type || 'task').trim().toLowerCase();
    if (NON_SWITCHABLE_WALL_TYPES.has(rawType)) return false;
    if (task.poll || task.kahoot || task.evaluationId || task.reviewId || task.bookId) {
        return false;
    }
    return !rawType || EDITABLE_WALL_TYPES.includes(rawType);
}

/**
 * Normaliza las URLs de imágenes de una publicación (máximo 4).
 */
export function normalizeTaskImages(task) {
    if (!task || typeof task !== 'object') return [];
    const list = Array.isArray(task.imageUrls) && task.imageUrls.length > 0
        ? task.imageUrls
        : (task.imageUrl ? [task.imageUrl] : []);
    const seen = new Set();
    const out = [];
    for (const raw of list) {
        if (typeof raw !== 'string') continue;
        const clean = raw.trim();
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        out.push(clean);
        if (out.length >= 4) break;
    }
    return out;
}

/**
 * Construye el estado inicial de edición con todos los campos editables de la publicación.
 */
export function buildInitialEditState(task) {
    return {
        type: task?.type || 'task',
        title: task?.title || '',
        description: task?.description || '',
        fileUrl: task?.fileUrl || task?.pdfUrl || '',
        pdfUrl: task?.pdfUrl || '',
        fileName: task?.fileName || '',
        imageUrls: normalizeTaskImages(task),
        videoUrl: task?.videoUrl || '',
        audioUrl: task?.audioUrl || '',
        geniallyUrl: task?.geniallyUrl || '',
        dueDate: task?.dueDate || '',
        dueTime: task?.dueTime || '',
        allowLate: Boolean(task?.allowLate),
        hideDate: Boolean(task?.hideDate),
        targetGroupId: task?.targetGroupId || 'all',
        targetGroupName: task?.targetGroupName || '',
        pollIsMultipleChoice: Boolean(task?.poll?.isMultipleChoice),
        pollOptions: Array.isArray(task?.poll?.options)
            ? task.poll.options.map((opt, idx) => ({
                id: opt?.id || `opt_existing_${idx}`,
                text: String(opt?.text || ''),
                voterIds: Array.isArray(opt?.voterIds) ? [...opt.voterIds] : []
            }))
            : []
    };
}

/**
 * Reconcilia las opciones editadas de una encuesta preservando los voterIds existentes.
 */
export function reconcileEditedPoll(existingPoll, editedOptions, isMultipleChoice) {
    const existingList = Array.isArray(existingPoll?.options) ? existingPoll.options : [];
    const existingVotersById = new Map();
    existingList.forEach((opt) => {
        if (opt && opt.id !== undefined && opt.id !== null) {
            existingVotersById.set(
                String(opt.id),
                Array.isArray(opt.voterIds) ? [...opt.voterIds] : []
            );
        }
    });

    const baseTs = Date.now();
    const validOptions = [];
    (Array.isArray(editedOptions) ? editedOptions : []).forEach((opt, idx) => {
        const text = String(opt?.text || '').trim();
        if (!text) return;
        const optId = opt?.id ? String(opt.id) : `opt_${baseTs}_${idx}`;
        const preservedVoters = existingVotersById.has(optId)
            ? existingVotersById.get(optId)
            : (Array.isArray(opt?.voterIds) ? [...opt.voterIds] : []);
        validOptions.push({
            id: optId,
            text,
            voterIds: preservedVoters
        });
    });

    if (validOptions.length < 2) {
        return {
            valid: false,
            error: 'La encuesta debe tener al menos 2 opciones con texto.'
        };
    }

    return {
        valid: true,
        poll: {
            ...(existingPoll && typeof existingPoll === 'object' ? existingPoll : {}),
            isMultipleChoice: Boolean(isMultipleChoice),
            options: validOptions
        }
    };
}

/**
 * Valida y construye el objeto de actualización completo para Firestore / estado local.
 */
export function buildPostEditUpdates(task, editData, options = {}) {
    const {
        academicGroups = [],
        extractGeniallyUrlFn = (v) => v,
        isKahoot = false,
        isPoll = false,
        isEvaluation = false,
        isSlides = false,
        isBook3D = false,
        editedKahootQuestions = null,
        isEditingKahootQuestions = false,
        validateKahootConfigFn = null,
        reconcileKahootParticipantsFn = null
    } = options;

    const cleanTitle = String(editData?.title || '').trim();
    const cleanDesc = String(editData?.description || '').trim();
    const cleanFileUrl = String(editData?.fileUrl || '').trim();
    const cleanFileName = cleanFileUrl ? String(editData?.fileName || '').trim() : '';
    const cleanImages = (Array.isArray(editData?.imageUrls) ? editData.imageUrls : [])
        .filter((u) => typeof u === 'string' && u.trim())
        .map((u) => u.trim())
        .slice(0, 4);
    const cleanVideoUrl = String(editData?.videoUrl || '').trim();
    const cleanAudioUrl = String(editData?.audioUrl || '').trim();
    const rawGenially = String(editData?.geniallyUrl || '').trim();
    const cleanGeniallyUrl = rawGenially
        ? String(extractGeniallyUrlFn(rawGenially) || '').trim()
        : '';

    const hasAnyMedia = Boolean(
        cleanFileUrl ||
        cleanImages.length > 0 ||
        cleanVideoUrl ||
        cleanAudioUrl ||
        cleanGeniallyUrl
    );

    if (!cleanTitle) {
        return {
            valid: false,
            error: !isKahoot && !isPoll && !isEvaluation && !isSlides && !isBook3D && !hasAnyMedia && !cleanDesc
                ? 'El título y la descripción no pueden estar vacíos.'
                : 'El título no puede estar vacío.'
        };
    }

    if (!isKahoot && !isPoll && !isEvaluation && !isSlides && !isBook3D && !hasAnyMedia && !cleanDesc) {
        return {
            valid: false,
            error: 'El título y la descripción no pueden estar vacíos.'
        };
    }

    const selectedGrpId = editData?.targetGroupId || 'all';
    const matchedGrp = (academicGroups || []).find((g) => {
        if (!g) return false;
        const cleanG = String(g.id || '').replace(/^acad_/i, '').trim().toLowerCase();
        const cleanTarget = String(selectedGrpId).replace(/^acad_/i, '').trim().toLowerCase();
        return String(g.id).toLowerCase() === String(selectedGrpId).toLowerCase() || cleanG === cleanTarget;
    });
    const selectedGrpName = matchedGrp
        ? matchedGrp.name
        : (selectedGrpId === 'all' ? 'Global' : (editData?.targetGroupName || ''));

    const updates = {
        title: cleanTitle,
        description: cleanDesc,
        hideDate: Boolean(editData?.hideDate),
        targetGroupId: selectedGrpId,
        targetGroupName: selectedGrpName,
        isEdited: true,
        updatedAt: Date.now()
    };

    if (canSwitchWallPostType(task) && EDITABLE_WALL_TYPES.includes(editData?.type)) {
        updates.type = editData.type;
    }

    if (!isBook3D) {
        updates.fileUrl = cleanFileUrl;
        updates.pdfUrl = '';
        updates.fileName = cleanFileName;
        updates.imageUrls = cleanImages;
        updates.imageUrl = cleanImages[0] || '';
        updates.videoUrl = cleanVideoUrl;
        updates.audioUrl = cleanAudioUrl;
        updates.geniallyUrl = cleanGeniallyUrl;
    }

    const nextType = updates.type || task?.type || 'task';
    if (nextType === 'task' || nextType === 'forum' || isPoll || isEvaluation) {
        const cleanDueDate = String(editData?.dueDate || '').trim();
        updates.dueDate = cleanDueDate || null;
        updates.dueTime = cleanDueDate ? (String(editData?.dueTime || '').trim() || null) : null;
        if (!isPoll) {
            updates.allowLate = Boolean(editData?.allowLate);
        }
    } else if (canSwitchWallPostType(task) && nextType === 'post') {
        updates.dueDate = null;
        updates.dueTime = null;
        updates.allowLate = true;
    }

    if (isPoll && Array.isArray(editData?.pollOptions) && editData.pollOptions.length > 0) {
        const pollRes = reconcileEditedPoll(task?.poll, editData.pollOptions, editData.pollIsMultipleChoice);
        if (!pollRes.valid) {
            return { valid: false, error: pollRes.error };
        }
        updates.poll = pollRes.poll;
    }

    if (isKahoot && isEditingKahootQuestions && typeof validateKahootConfigFn === 'function') {
        const validation = validateKahootConfigFn(editedKahootQuestions);
        if (!validation.valid) {
            return { valid: false, error: `⚠️ ${validation.error}` };
        }
        const currentKahoot = task?.kahoot || {};
        const reconciledParticipants = typeof reconcileKahootParticipantsFn === 'function'
            ? reconcileKahootParticipantsFn(currentKahoot.participants || {}, validation.normalizedQuestions)
            : (currentKahoot.participants || {});
        const clampedQIdx = Math.max(
            0,
            Math.min(
                Number(currentKahoot.currentQuestionIndex) || 0,
                Math.max(0, validation.normalizedQuestions.length - 1)
            )
        );
        updates.kahoot = {
            ...currentKahoot,
            questions: validation.normalizedQuestions,
            participants: reconciledParticipants,
            currentQuestionIndex: clampedQIdx,
            musicEnabled: currentKahoot.musicEnabled !== false,
            allowNicknameChange: currentKahoot.allowNicknameChange !== false,
            updatedAt: Date.now()
        };
    }

    return { valid: true, updates };
}

/**
 * Extrae instantánea de todos los campos multimedia susceptibles de limpieza en Storage.
 */
export function extractPostMediaSnapshot(obj) {
    return {
        fileUrl: obj?.fileUrl || '',
        pdfUrl: obj?.pdfUrl || '',
        imageUrl: obj?.imageUrl || '',
        imageUrls: Array.isArray(obj?.imageUrls) ? obj.imageUrls : [],
        videoUrl: obj?.videoUrl || '',
        audioUrl: obj?.audioUrl || '',
        description: obj?.description || '',
        kahoot: obj?.kahoot || null
    };
}

/**
 * Devuelve las URLs temporales subidas durante la edición que no quedaron en `baseObj`.
 */
export function findOrphanedTempUrls(tempUrls, baseObj) {
    const list = Array.isArray(tempUrls) ? tempUrls : [];
    if (list.length === 0) return [];
    const snapshot = extractPostMediaSnapshot(baseObj);
    const keepSet = new Set();
    [snapshot.fileUrl, snapshot.pdfUrl, snapshot.imageUrl, snapshot.videoUrl, snapshot.audioUrl].forEach((u) => {
        if (typeof u === 'string' && u.trim()) keepSet.add(u.trim());
    });
    (snapshot.imageUrls || []).forEach((u) => {
        if (typeof u === 'string' && u.trim()) keepSet.add(u.trim());
    });
    const seen = new Set();
    const orphaned = [];
    for (const raw of list) {
        if (typeof raw !== 'string') continue;
        const clean = raw.trim();
        if (!clean || keepSet.has(clean) || seen.has(clean)) continue;
        seen.add(clean);
        orphaned.push(clean);
    }
    return orphaned;
}
