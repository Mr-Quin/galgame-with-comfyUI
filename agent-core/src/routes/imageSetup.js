import { Router } from 'express';
import {
  deleteConnection, deleteProfile, draftConnection, publicImageSetup, saveBindings, saveConnection, saveProfile,
} from '../services/imageSetup.js';
import { restartComfyClient } from '../services/comfyClient.js';
import { checkImageProviderConnection, resetImageServiceHealth } from '../services/imageServiceHealth.js';

const router = Router();

function respond(res, change) {
  try {
    const result = change();
    res.json({ ok: true, ...(result && typeof result === 'object' ? result : {}), setup: publicImageSetup() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
}

function connectionsChanged() {
  restartComfyClient();
  resetImageServiceHealth();
}

// GET /api/image-setup：连接、配置与用途分配
router.get('/', (_req, res) => {
  res.json(publicImageSetup());
});

// POST /api/image-setup/connections：新建或修改连接（带 id 为修改）
router.post('/connections', (req, res) => {
  respond(res, () => {
    const id = saveConnection(req.body || {});
    connectionsChanged();
    return { id };
  });
});

router.delete('/connections/:id', (req, res) => {
  respond(res, () => {
    deleteConnection(req.params.id);
    connectionsChanged();
  });
});

// POST /api/image-setup/connections/test：测试编辑中的连接（未填密钥时沿用已保存的）
router.post('/connections/test', async (req, res) => {
  let connection;
  try { connection = draftConnection(req.body || {}); }
  catch (err) { return res.status(400).json({ connected: false, error: err.message }); }
  res.json(await checkImageProviderConnection({ connection, model: req.body?.model }));
});

// POST /api/image-setup/profiles：新建或修改配置（带 id 为修改）
router.post('/profiles', (req, res) => {
  respond(res, () => {
    const id = saveProfile(req.body || {});
    resetImageServiceHealth();
    return { id };
  });
});

router.delete('/profiles/:id', (req, res) => {
  respond(res, () => deleteProfile(req.params.id));
});

// PUT /api/image-setup/bindings：默认配置、各用途配置与 ComfyUI 备用配置
router.put('/bindings', (req, res) => {
  respond(res, () => {
    saveBindings(req.body || {});
    resetImageServiceHealth();
  });
});

export default router;
