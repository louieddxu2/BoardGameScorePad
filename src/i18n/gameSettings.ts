import { useTranslation } from './index';

export const gameSettingsTranslations = {
  'zh-TW': {
    title: "編輯遊戲設置",
    subtitle: "全域設定",
    general_section: "基本資訊",
    bgg_id_label: "BoardGameGeek ID",
    colors_section: "玩家代表色",
    colors_desc: "設定此遊戲專用的玩家顏色順序。\n新增玩家時，系統將依此順序自動分配顏色。",
    colors_selected: "已選順序 (點擊移除)",
    colors_palette: "點擊選擇顏色 (依序加入)",
    btn_save: "儲存設定",
    reset_default: "重置為系統預設",
    reset_colors_confirm_msg: "確認要重設色盤為預設值嗎？這會清除目前的排序。",
    colors_auto_assign: "(系統自動分配)",
    modules_section: "模組",
    modules_desc: "分組：同一組的模組每局只選固定幾個，例如每種動物選一張計分卡。\nBGG ID：模組對應的擴充，用來記錄每局玩了哪些擴充；變體或自訂規則留空。",
    modules_placeholder: "BGG ID，多個用逗號分隔",
    modules_group_placeholder: "分組（不分組留空）",
    modules_group_optional: "可以不選",
    modules_group_pick: "每局選 {n} 個"
  },
  'en': {
    title: "Game Settings",
    subtitle: "Global Configuration",
    general_section: "General Info",
    bgg_id_label: "BoardGameGeek ID",
    colors_section: "Player Colors",
    colors_desc: "Set the priority order of player colors for this game.\nNew players will be assigned colors in this sequence.",
    colors_selected: "Selected Order (Tap to remove)",
    colors_palette: "Tap to append color",
    btn_save: "Save Settings",
    reset_default: "Reset to Default",
    reset_colors_confirm_msg: "Reset colors to default? This will clear the current order.",
    colors_auto_assign: "(Auto-assigned)",
    modules_section: "Modules",
    modules_desc: "Group: a game uses a set number of modules from each group, such as one scoring card per animal.\nBGG ID: the expansion a module stands for, to record which expansions each game used; leave variants and house rules empty.",
    modules_placeholder: "BGG ID; separate several with commas",
    modules_group_placeholder: "Group (leave empty for none)",
    modules_group_optional: "Can be left unused",
    modules_group_pick: "Pick {n} per game"
  }
};
