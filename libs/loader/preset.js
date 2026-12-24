// 把业务 preset 原样透传给 @kne/remote-loader，不改动 token 解析与版本覆盖逻辑
const applyPreset = (RL, preset) => {
  if (preset && typeof RL.preset === 'function') {
    RL.preset(preset);
  }
  return typeof RL.getGlobal === 'function' ? RL.getGlobal() : preset;
};

module.exports = { applyPreset };
