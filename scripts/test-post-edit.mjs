// scripts/test-post-edit.mjs
import assert from 'node:assert/strict';
import {
    EDITABLE_WALL_TYPES,
    canSwitchWallPostType,
    normalizeTaskImages,
    buildInitialEditState,
    reconcileEditedPoll,
    buildPostEditUpdates,
    extractPostMediaSnapshot,
    findOrphanedTempUrls
} from '../src/utils/postEditHelpers.js';

console.log('== Pruebas de Edición Completa y Reemplazo de Documentos ==');

// 1. buildInitialEditState para task, post, forum, poll, legado pdfUrl e imageUrl
{
    assert.deepEqual(EDITABLE_WALL_TYPES, ['post', 'task', 'forum']);

    const legacyTask = {
        type: 'task',
        title: 'Taller 1',
        description: 'Lee el archivo',
        pdfUrl: 'https://storage.example/old.pdf',
        fileName: 'taller_v1.pdf',
        imageUrl: 'https://storage.example/img1.jpg',
        videoUrl: 'https://youtu.be/abc123',
        audioUrl: 'https://storage.example/aud.webm',
        geniallyUrl: 'https://view.genially.com/xyz',
        dueDate: '2026-12-10',
        dueTime: '23:59',
        allowLate: true,
        hideDate: true,
        targetGroupId: 'grp1',
        targetGroupName: 'TIC'
    };
    const state1 = buildInitialEditState(legacyTask);
    assert.equal(state1.fileUrl, 'https://storage.example/old.pdf', 'Debe migrar pdfUrl a fileUrl');
    assert.deepEqual(state1.imageUrls, ['https://storage.example/img1.jpg'], 'Debe migrar imageUrl a imageUrls');
    assert.equal(state1.allowLate, true);
    assert.equal(state1.hideDate, true);
    assert.equal(state1.targetGroupId, 'grp1');

    const pollTask = {
        type: 'poll',
        title: '¿Tema favorito?',
        description: 'Elige',
        poll: {
            isMultipleChoice: true,
            options: [
                { id: 'o1', text: 'Grammar', voterIds: ['u1', 'u2'] },
                { id: 'o2', text: 'Speaking', voterIds: ['u3'] }
            ]
        }
    };
    const statePoll = buildInitialEditState(pollTask);
    assert.equal(statePoll.pollIsMultipleChoice, true);
    assert.equal(statePoll.pollOptions.length, 2);
    assert.deepEqual(statePoll.pollOptions[0].voterIds, ['u1', 'u2']);

    const postState = buildInitialEditState({ type: 'post', title: 'Aviso' });
    assert.equal(postState.type, 'post');
    const forumState = buildInitialEditState({ type: 'forum', title: 'Debate' });
    assert.equal(forumState.type, 'forum');
    console.log('  OK  1. buildInitialEditState maneja task, post, forum, poll y campos legado');
}

// 2. canSwitchWallPostType para todos los tipos
{
    assert.equal(canSwitchWallPostType({ type: 'post' }), true);
    assert.equal(canSwitchWallPostType({ type: 'task' }), true);
    assert.equal(canSwitchWallPostType({ type: 'forum' }), true);
    assert.equal(canSwitchWallPostType({ type: 'poll', poll: {} }), false);
    assert.equal(canSwitchWallPostType({ type: 'kahoot', kahoot: {} }), false);
    assert.equal(canSwitchWallPostType({ type: 'evaluation', evaluationId: 'e1' }), false);
    assert.equal(canSwitchWallPostType({ type: 'slides', reviewId: 'r1' }), false);
    assert.equal(canSwitchWallPostType({ type: 'review', reviewId: 'r1' }), false);
    assert.equal(canSwitchWallPostType({ type: 'book3d', bookId: 'b1' }), false);
    assert.equal(canSwitchWallPostType({ type: 'task', poll: { options: [] } }), false);
    console.log('  OK  2. canSwitchWallPostType permite solo post/task/forum sin modulo especial');
}

// 3. Reemplazo de documento (fileUrl nuevo + fileName nuevo + limpieza de pdfUrl legado)
{
    const task = {
        id: 't1',
        type: 'task',
        title: 'Guía',
        description: 'Descargar',
        pdfUrl: 'https://storage.example/viejo.pdf',
        fileName: 'viejo.pdf'
    };
    const edit = {
        ...buildInitialEditState(task),
        fileUrl: 'https://storage.example/nuevo.pdf',
        fileName: 'nuevo_reemplazo.pdf'
    };
    const res = buildPostEditUpdates(task, edit);
    assert.equal(res.valid, true);
    assert.equal(res.updates.fileUrl, 'https://storage.example/nuevo.pdf');
    assert.equal(res.updates.pdfUrl, '', 'Debe limpiar pdfUrl legado al guardar');
    assert.equal(res.updates.fileName, 'nuevo_reemplazo.pdf');
    assert.equal(res.updates.isEdited, true);
    console.log('  OK  3. Reemplazo de documento actualiza fileUrl/fileName y limpia pdfUrl legado');
}

// 4. Eliminación completa de documento
{
    const task = {
        id: 't2',
        type: 'task',
        title: 'Lectura',
        description: 'Texto',
        fileUrl: 'https://storage.example/doc.pdf',
        pdfUrl: 'https://storage.example/legacy.pdf',
        fileName: 'doc.pdf'
    };
    const edit = {
        ...buildInitialEditState(task),
        fileUrl: '',
        pdfUrl: '',
        fileName: 'doc.pdf'
    };
    const res = buildPostEditUpdates(task, edit);
    assert.equal(res.valid, true);
    assert.equal(res.updates.fileUrl, '');
    assert.equal(res.updates.pdfUrl, '');
    assert.equal(res.updates.fileName, '');
    console.log('  OK  4. Eliminación completa de documento limpia fileUrl, pdfUrl y fileName');
}

// 5. Agregar/reemplazar/eliminar imágenes (imageUrls + imageUrl principal + tope de 4)
{
    const dedup = normalizeTaskImages({
        imageUrls: [' https://img/1.jpg ', 'https://img/1.jpg', 'https://img/2.jpg', 'https://img/3.jpg', 'https://img/4.jpg', 'https://img/5.jpg']
    });
    assert.equal(dedup.length, 4, 'Debe respetar maximo 4 imagenes');

    const task = {
        type: 'post',
        title: 'Fotos',
        description: 'Galeria',
        imageUrl: 'https://img/1.jpg',
        imageUrls: ['https://img/1.jpg', 'https://img/2.jpg']
    };
    const res = buildPostEditUpdates(task, {
        ...buildInitialEditState(task),
        imageUrls: ['https://img/2.jpg', 'https://img/3.jpg', 'https://img/4.jpg', 'https://img/5.jpg', 'https://img/6.jpg']
    });
    assert.equal(res.valid, true);
    assert.equal(res.updates.imageUrls.length, 4);
    assert.equal(res.updates.imageUrl, 'https://img/2.jpg', 'Debe sincronizar imageUrl con la primera imagen');

    const resEmpty = buildPostEditUpdates(task, { ...buildInitialEditState(task), imageUrls: [] });
    assert.equal(resEmpty.valid, true);
    assert.deepEqual(resEmpty.updates.imageUrls, []);
    assert.equal(resEmpty.updates.imageUrl, '');
    console.log('  OK  5. Imágenes soportan reemplazo, eliminación, límite de 4 y sincronización de imageUrl');
}

// 6. Editar video, audio y Genially
{
    const task = { type: 'post', title: 'Multimedia', description: 'Recursos' };
    const res = buildPostEditUpdates(
        task,
        {
            ...buildInitialEditState(task),
            videoUrl: 'https://youtu.be/xyz999',
            audioUrl: 'https://storage.example/nota.webm',
            geniallyUrl: '<iframe src="https://view.genially.com/demo123"></iframe>'
        },
        {
            extractGeniallyUrlFn: (raw) => {
                const m = raw.match(/src="([^"]+)"/i);
                return m ? m[1] : raw;
            }
        }
    );
    assert.equal(res.valid, true);
    assert.equal(res.updates.videoUrl, 'https://youtu.be/xyz999');
    assert.equal(res.updates.audioUrl, 'https://storage.example/nota.webm');
    assert.equal(res.updates.geniallyUrl, 'https://view.genially.com/demo123');
    console.log('  OK  6. Edición de video, audio y URL de Genially funciona correctamente');
}

// 7. Cambio de tipo post <-> task y quitar fecha límite
{
    const postTask = { type: 'post', title: 'Aviso', description: 'Ahora será tarea' };
    const resToTask = buildPostEditUpdates(postTask, {
        ...buildInitialEditState(postTask),
        type: 'task',
        dueDate: '2026-12-20',
        dueTime: '18:00',
        allowLate: false
    });
    assert.equal(resToTask.valid, true);
    assert.equal(resToTask.updates.type, 'task');
    assert.equal(resToTask.updates.dueDate, '2026-12-20');
    assert.equal(resToTask.updates.dueTime, '18:00');
    assert.equal(resToTask.updates.allowLate, false);

    const taskToPost = {
        type: 'task',
        title: 'Tarea',
        description: 'Ahora aviso',
        dueDate: '2026-12-20',
        dueTime: '18:00',
        allowLate: false
    };
    const resToPost = buildPostEditUpdates(taskToPost, {
        ...buildInitialEditState(taskToPost),
        type: 'post'
    });
    assert.equal(resToPost.valid, true);
    assert.equal(resToPost.updates.type, 'post');
    assert.equal(resToPost.updates.dueDate, null);
    assert.equal(resToPost.updates.dueTime, null);

    const resClearDue = buildPostEditUpdates(taskToPost, {
        ...buildInitialEditState(taskToPost),
        dueDate: '',
        dueTime: '18:00'
    });
    assert.equal(resClearDue.valid, true);
    assert.equal(resClearDue.updates.dueDate, null);
    assert.equal(resClearDue.updates.dueTime, null);
    console.log('  OK  7. Cambio de tipo post <-> task y limpieza de fecha límite');
}

// 8. Validación: permite descripción vacía con adjunto; rechaza título vacío o vacío total
{
    const taskWithDoc = { type: 'task', title: 'Solo archivo', description: '' };
    const validWithDoc = buildPostEditUpdates(taskWithDoc, {
        ...buildInitialEditState(taskWithDoc),
        fileUrl: 'https://storage.example/guia.pdf',
        fileName: 'guia.pdf'
    });
    assert.equal(validWithDoc.valid, true, 'Debe permitir descripcion vacia cuando hay adjunto');

    const emptyTitle = buildPostEditUpdates(taskWithDoc, {
        ...buildInitialEditState(taskWithDoc),
        title: '   ',
        fileUrl: 'https://storage.example/guia.pdf'
    });
    assert.equal(emptyTitle.valid, false);

    const emptyAll = buildPostEditUpdates(taskWithDoc, {
        ...buildInitialEditState(taskWithDoc),
        title: 'Titulo',
        description: '   '
    });
    assert.equal(emptyAll.valid, false);
    console.log('  OK  8. Validación permite descripción vacía con adjunto y rechaza título/contenido vacíos');
}

// 9. reconcileEditedPoll preserva voterIds, permite editar textos, agregar opción, alternar multiple y valida >= 2
{
    const existingPoll = {
        isMultipleChoice: false,
        options: [
            { id: 'opt_1', text: 'Opción A', voterIds: ['est_1', 'est_2'] },
            { id: 'opt_2', text: 'Opción B', voterIds: ['est_3'] }
        ]
    };
    const reconciled = reconcileEditedPoll(
        existingPoll,
        [
            { id: 'opt_1', text: 'Opción A editada', voterIds: [] },
            { id: 'opt_2', text: 'Opción B editada', voterIds: ['est_3'] },
            { id: 'opt_3', text: 'Opción C nueva', voterIds: [] },
            { id: 'opt_4', text: '   ', voterIds: [] }
        ],
        true
    );
    assert.equal(reconciled.valid, true);
    assert.equal(reconciled.poll.isMultipleChoice, true);
    assert.equal(reconciled.poll.options.length, 3);
    assert.deepEqual(reconciled.poll.options[0].voterIds, ['est_1', 'est_2'], 'Debe preservar voterIds reales desde existingPoll');
    assert.equal(reconciled.poll.options[0].text, 'Opción A editada');
    assert.equal(reconciled.poll.options[2].text, 'Opción C nueva');

    const invalidPoll = reconcileEditedPoll(existingPoll, [{ id: 'opt_1', text: 'Unica' }], false);
    assert.equal(invalidPoll.valid, false);
    console.log('  OK  9. reconcileEditedPoll preserva voterIds reales y valida mínimo 2 opciones');
}

// 10. findOrphanedTempUrls detecta huérfanos sin tocar URLs activas
{
    const snap = extractPostMediaSnapshot({
        fileUrl: 'https://s/final.pdf',
        imageUrls: ['https://s/img1.jpg'],
        videoUrl: '',
        audioUrl: 'https://s/aud.webm'
    });
    const orphaned = findOrphanedTempUrls(
        [
            'https://s/temp_abandoned_1.pdf',
            'https://s/final.pdf',
            'https://s/img1.jpg',
            'https://s/temp_abandoned_2.jpg',
            'https://s/temp_abandoned_1.pdf'
        ],
        snap
    );
    assert.deepEqual(orphaned, ['https://s/temp_abandoned_1.pdf', 'https://s/temp_abandoned_2.jpg']);
    console.log('  OK  10. findOrphanedTempUrls detecta temporales huérfanos sin tocar URLs activas');
}

console.log('TODAS LAS PRUEBAS DE EDICIÓN COMPLETA PASARON');
