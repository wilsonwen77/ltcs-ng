# 原始採樣完整度基線（2026-11-01）

> 來源：`D:/life/LTCS-inventory/parsed/all_modules.json`（逐筆 238 模組）。這份表是可追溯基線，不把頁面存在誤算為端到端完成。
>
> 狀態規則：有現行入口或 backend domain 只標「部分完成」；沒有可對應證據標「未開始」；申報、金流、薪資、政府上傳與通報標「紅線待裁」。

| 原碼 | 子系統 | 原始模組 | 原始 URL | 現行狀態 | 證據或缺口 | owner |
|---|---|---|---|---|---|---|
| 0101 | HomeCare居家 | 營運儀錶板 | ../forms/Dashboard.html | 部分完成 | backend/dashboard；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0201 | HomeCare居家 | 個案管理 | ../forms/CaseManagement.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0202 | HomeCare居家 | 個案請假作業 | ../forms/CaseLeave.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0203 | HomeCare居家 | 訪視排程 | ../forms/LTCCaseVisit.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0204 | HomeCare居家 | 個案排班自動延展設定 | ../forms/CaseIsAutoSchedule.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0211 | HomeCare居家 | 個案開案單 | ../forms/OpenCaseSheet.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0213 | HomeCare居家 | ADL量表 | ../forms/LTCCaseADL.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0214 | HomeCare居家 | IADL量表 | ../forms/LTCCaseIADL.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0214-1 | HomeCare居家 | BSRS量表 | ../forms/LTCCaseBSRS.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0214-2 | HomeCare居家 | SARC-F表 | ../forms/LTCCaseSARCF.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0215 | HomeCare居家 | 個案轉介單 | ../forms/ReferralForm.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0216 | HomeCare居家 | 個案結案單 | ../forms/ClosingForm.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0217 | HomeCare居家 | 個別化活動紀錄 | ../forms/LTCCaseActivityLog.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0302 | HomeCare居家 | 空班查詢 | ../forms/ClassSpace.html | 部分完成 | backend/appointment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0303 | HomeCare居家 | 排班延展管理 | forms/ScheduleExtends.html | 部分完成 | backend/appointment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 041a | HomeCare居家 | 居服員管理 | ../forms/User.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 041b | HomeCare居家 | 角色管理 | ../forms/UserGroup.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 041e | HomeCare居家 | 員工請假審核 | ../forms/ExecutiveLeaveCheck.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 041f | HomeCare居家 | 個案主要居服員管理 | ../forms/AttendantCase.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 041g | HomeCare居家 | 督導所屬居服員管理 | ../forms/Supervisor.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 041h | HomeCare居家 | 督導所屬個案管理 | ../forms/SupervisorCase.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 041i | HomeCare居家 | 副督導管理 | ../forms/DeputySupervisor.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0420 | HomeCare居家 | 公告管理 | ../forms/Bulletin.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0421 | HomeCare居家 | 訊息管理 | ../forms/Message.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0430 | HomeCare居家 | 居服員回報問題 | ../forms/AttendantReport.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0501 | HomeCare居家 | 個案服務項目統計表 | ../forms/CaseServItemCalc.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0502 | HomeCare居家 | 個案生理測量記錄 | ../forms/CaseMeasurement.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0504 | HomeCare居家 | 個案服務請款單與收據 | ../forms/CasePayRequest.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 0506 | HomeCare居家 | 個案異動總表 | ../forms/CaseChanges.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0511 | HomeCare居家 | 居服員服務項目統計表 | ../forms/AttServItemCalc.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0512 | HomeCare居家 | 居服員服務紀錄單(列印紙本) | ../forms/ServiceRecordSheet.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0513 | HomeCare居家 | 居服員出勤記錄表(修改打卡) | ../forms/SignWorkReport.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0514 | HomeCare居家 | 居服員工作日誌 | ../forms/CaseScheduleNote.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0515 | HomeCare居家 | 居服員體溫紀錄 | ../forms/UserTemperature.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0516 | HomeCare居家 | 居服員服務品質調查稽核表 | ../forms/AttQualityRecord.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0517 | HomeCare居家 | 居服員個別督導紀錄單 | ../forms/UserSingleInterview.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0518 | HomeCare居家 | 會議記錄單／團督單 | ../forms/UserMultipleInterview.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 051A | HomeCare居家 | 居服員整年度出勤時數 | ../forms/AttendantHourTimeOfYear.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 051B | HomeCare居家 | 居服員轉場清冊 | ../forms/AttendantTransition.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 051C | HomeCare居家 | 居服員代購項目 | ../forms/CaseScheduleNoteBA16.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 051D | HomeCare居家 | 緊急意外事件紀錄單 | ../forms/EmergencyAccidentReport.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0521 | HomeCare居家 | 督導服務業績統計表 | ../forms/SupServItemCalc.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0522 | HomeCare居家 | 服務地圖 | ../forms/ServiceMap.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0523 | HomeCare居家 | 每月共案名冊 | ../forms/MonthCaseConspirator.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0524 | HomeCare居家 | BA14回診資訊 | ../forms/BA14Return.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0525 | HomeCare居家 | 服務紀錄總表 | ../forms/ServiceRecordSummary.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0526 | HomeCare居家 | 每月超額統計表 | ../forms/ExcessStatistics.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0527 | HomeCare居家 | 每月A碼預估 | ../forms/MonthACodeForecast.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0531 | HomeCare居家 | 訪視統計總表 | ../forms/ServiceEnergyStat.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0532 | HomeCare居家 | 打卡異動紀錄 | ../forms/SignWorkRecord.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0533 | HomeCare居家 | 員工打卡紀錄 | ../forms/AgencyUserSign.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0534 | HomeCare居家 | 服務統計表 | ../forms/GroupStatistics.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0535 | HomeCare居家 | 首頁完整資訊 | ../forms/IndexCompleteInformation.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0543 | HomeCare居家 | 機構排班表下載 | ../forms/CustomScheduleExcel.html | 部分完成 | backend/appointment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0544 | HomeCare居家 | 機構疫苗統計 | ../Agency/AgencyVaccine.html | 部分完成 | backend/immunization；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0546 | HomeCare居家 | 機構操作記錄 | ../Agency/AgencyOperation.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0601 | HomeCare居家 | 評鑑作業 | ../Evaluation/AgencyBenchmark.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0701 | HomeCare居家 | QD110-服務紀錄下載 | ../forms/FeeRecDownload.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0711 | HomeCare居家 | (一) 服務記錄申報 | ../forms/FeeItem.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 0712 | HomeCare居家 | (二) 服務紀錄刪除 | ../forms/FeeItemDel.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0713 | HomeCare居家 | (三) 支審系統上傳 | ../forms/FeeAPIUpload.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 0721 | HomeCare居家 | 臺南市長照上傳 | ../AfuCare/AfuCare.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 0811 | HomeCare居家 | 員工薪資 | ../forms/AttendantSalary.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 0812 | HomeCare居家 | A碼項目清冊匯入 | ../forms/ACodeImport.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0821 | HomeCare居家 | 薪資設定(抽成) | ../forms/AgencySalary.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 0822 | HomeCare居家 | 薪資項目設定 | ../forms/GroupSalaryItem.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 0822_1 | HomeCare居家 | 薪資設定批次修改 | ../forms/SalaryBatchUpdate.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 0823 | HomeCare居家 | 加班費設定 | ../forms/OverTime.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0824 | HomeCare居家 | 服務績效獎金設定 | ../forms/HourBonus.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0911 | HomeCare居家 | 機構基本資料 | ../forms/Agency.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0913 | HomeCare居家 | 電子章上傳 | ../forms/SignatureUpload.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 0914 | HomeCare居家 | 服務項目 | ../forms/ServiceItem.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 0915 | HomeCare居家 | 國例假日設定 | ../forms/StateHolidays.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0916 | HomeCare居家 | 集團員工 | ../forms/GroupUser.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0917 | HomeCare居家 | 片語管理 | ../forms/GroupPhrase.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 0919 | HomeCare居家 | 更改集團登入密碼 | ../forms/GroupChangePassword.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 091A | HomeCare居家 | 集團系統設定 | ../forms/GroupItemSet.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 091B | HomeCare居家 | 機構系統設定 | ../forms/AgencyItemSet.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 091C | HomeCare居家 | 服務項目照顧目標預設值 | ../forms/LTCItemDefault.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 091D | HomeCare居家 | 常見問題 | ../forms/Question.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 091E | HomeCare居家 | AI使用查詢 | ../forms/AIUseLog.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1111 | DayCare日照 | 營運儀錶板 | ../dayCare/Dashboard.html | 部分完成 | backend/dashboard；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1211 | DayCare日照 | 個案管理 | ../dayCare/CaseManagement.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1212 | DayCare日照 | 個案請假作業 | ../dayCare/CaseLeave.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1213 | DayCare日照 | 個案排班自動延展設定 | ../dayCare/CaseIsAutoSchedule.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1215 | DayCare日照 | ADL量表 | ../dayCare/LTCCaseADL.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1216 | DayCare日照 | IADL量表 | ../dayCare/LTCCaseIADL.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1217 | DayCare日照 | SPMSQ量表 | ../dayCare/LTCCaseSPMSQ.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1218 | DayCare日照 | 跌倒篩檢量表 | ../dayCare/LTCCaseFALL.html | 部分完成 | backend/fall；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 121B | DayCare日照 | BSRS情緒量表 | ../dayCare/LTCCaseBSRS.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 121C | DayCare日照 | AD8失智量表 | ../dayCare/LTCCaseAD8.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1220 | DayCare日照 | 個別化活動紀錄 | ../dayCare/LTCCaseActivityLog.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1302 | DayCare日照 | 空班查詢 | ../dayCaresupervisor/ClassSpace.html | 部分完成 | backend/appointment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1311 | DayCare日照 | 排班 | ../dayCare/Schedule.html | 部分完成 | backend/appointment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1411 | DayCare日照 | 交通車管理 | ../dayCare/Traffic.html | 部分完成 | backend/transport；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1413 | DayCare日照 | 已服務簡易交通車排班 | ../dayCare/EasyTrafficCarSign.html | 部分完成 | backend/appointment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1414 | DayCare日照 | 簡易交通車排班預設當日個案 | ../dayCare/EasyTrafficCarCase.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 151a | DayCare日照 | 角色管理 | ../dayCare/UserGroup.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 151b | DayCare日照 | 照服員管理 | ../dayCare/User.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 151d | DayCare日照 | 員工請假審核 | ../dayCare/ExecutiveLeaveCheck.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 151e | DayCare日照 | 主任所屬照服員管理 | ../dayCare/Supervisor.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 151f | DayCare日照 | 主任所屬個案管理 | ../dayCare/SupervisorCase.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 151g | DayCare日照 | 個案主要照服員管理 | ../dayCare/AttendantCase.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1521 | DayCare日照 | 菜單管理 | ../dayCare/FoodManagement.html | 部分完成 | backend/menu；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1522 | DayCare日照 | 每月菜單 | ../dayCare/MonthMenu.html | 部分完成 | backend/menu；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1531 | DayCare日照 | 公告管理 | ../dayCare/Bulletin.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1532 | DayCare日照 | 訊息管理 | ../dayCare/Message.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1541 | DayCare日照 | 活動列表 | ../dayCare/Activity.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1542 | DayCare日照 | 活動紀錄表 | ../dayCare/ActivityRecord.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1543 | DayCare日照 | 活動報名表 | ../dayCare/ActivityApply.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1551 | DayCare日照 | 異常事件建檔 | ../dayCare/Event.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1552 | DayCare日照 | 個案申訴 | ../dayCare/CaseAppeal.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1553 | DayCare日照 | 員工申訴 | ../dayCare/UserAppeal.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1611 | DayCare日照 | 個案統計表 | ../dayCare/CaseCalc.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1612 | DayCare日照 | 個案生理測量紀錄 | ../dayCare/CaseMeasurement.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1613 | DayCare日照 | 個案請款單與收據 | ../dayCare/CasePayRequest.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 1614 | DayCare日照 | 個案活動紀錄表 | ../dayCare/CaseActivityRecord.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1615 | DayCare日照 | 個案每日服務紀錄單 | ../dayCare/CaseService.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1616 | DayCare日照 | 個案身高體重紀錄表 | ../dayCare/HeightWeightRecord.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1617 | DayCare日照 | 個案給藥紀錄表 | ../dayCare/DayCareServiceMedicine.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1618 | DayCare日照 | 個案個別化照護計畫表(B表延伸) | ../dayCare/BSheetExtend.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1619 | DayCare日照 | 個案照顧計畫執行紀錄表 (C表) | ../dayCare/CSheet.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 161A | DayCare日照 | 個案臨時住宿紀錄表(D表) | ../dayCare/DSheet.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 161B | DayCare日照 | 個案照顧紀錄 | ../dayCare/DayCareServiceNote.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 161C | DayCare日照 | 個案電訪/面訪紀錄表 | ../dayCare/DayCareVisit.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1621 | DayCare日照 | 照服員服務紀錄單(列印紙本) | ../dayCare/ServiceRecordSheet.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1622 | DayCare日照 | 出勤紀錄表(修改打卡) | ../dayCare/SignWorkReport.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1623 | DayCare日照 | 照服員服務品質調查稽核表 | ../dayCare/AttQualityRecord.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1624 | DayCare日照 | 照服員個別督導紀錄單 | ../dayCare/UserSingleInterview.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1625 | DayCare日照 | 會議記錄單／團督單 | ../dayCare/UserMultipleInterview.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1626 | DayCare日照 | 照服員整年度出勤時數 | ../dayCare/AttendantHourTimeOfYear.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1627 | DayCare日照 | 緊急意外事件紀錄單 | ../dayCare/EmergencyAccidentReport.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1631 | HomeCare居家 | 員工打卡紀錄 | ../dayCare/AgencyUserSign.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1632 | DayCare日照 | 員工體溫紀錄 | ../dayCare/UserTemperature.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1644 | DayCare日照 | 打卡異動紀錄 | ../dayCare/SignWorkRecord.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1645 | DayCare日照 | 服務統計表 | ../dayCare/GroupStatistics.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1646 | HomeCare居家 | 機構疫苗統計 | ../dayCare/AgencyVaccine.html | 部分完成 | backend/immunization；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1647 | HomeCare居家 | 機構操作記錄 | ../dayCare/AgencyOperation.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1648 | DayCare日照 | 每月A碼預估 | ../dayCare/MonthACodeForecast.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1711 | DayCare日照 | 員工薪資 | ../dayCare/AttendantSalary.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 1712 | DayCare日照 | A碼清冊匯入 | ../dayCare/ACodeImport.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1721 | HomeCare居家 | 薪資設定(抽成) | ../dayCare/AgencySalary.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 1722 | DayCare日照 | 薪資項目設定 | ../dayCare/GroupSalaryItem.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 1723 | DayCare日照 | 加班費設定 | ../dayCare/OverTime.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1811 | DayCare日照 | QD110-服務紀錄下載 | ../dayCare/FeeRecDownload.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1821 | DayCare日照 | 服務記錄申報 | ../dayCare/FeeItem.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 1822 | DayCare日照 | 服務紀錄刪除 | ../dayCare/FeeItemDel.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1823 | DayCare日照 | 支審系統上傳 | ../dayCare/FeeAPIUpload.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 1901 | HomeCare居家 | 評鑑作業 | ../Evaluation/DayCareAgencyBenchmark.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A11 | HomeCare居家 | 機構基本資料 | ../dayCare/Agency.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A12 | DayCare日照 | 電子章上傳 | ../dayCare/SignatureUpload.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 1A13 | DayCare日照 | 服務項目 | ../dayCare/ServiceItem.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1A14 | DayCare日照 | 服務項目照顧目標預設值 | ../dayCare/LTCItemDefault.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1A15 | DayCare日照 | 國例假日設定 | ../dayCare/StateHolidays.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A16 | DayCare日照 | 集團員工 | ../dayCare/GroupUser.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A17 | DayCare日照 | 片語管理 | ../dayCare/GroupPhrase.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A18 | DayCare日照 | 更改集團登入密碼 | ../dayCare/GroupChangePassword.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A19 | DayCare日照 | 集團系統設定 | ../dayCare/GroupItemSet.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A1A | HomeCare居家 | 機構系統設定 | ../dayCare/AgencyItemSet.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A1B | DayCare日照 | 常見問題 | ../dayCare/Question.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A1C | DayCare日照 | 個別化照護計畫表預設值 | ../dayCare/BSheetExtendDefault.html | 部分完成 | backend/careplan；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 1A1D | DayCare日照 | AI使用查詢 | ../dayCare/AIUseLog.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 1A25 | DayCare日照 | 儀器未自動寫入資料 | ../dayCare/NoCaseMeasurement.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2111 | LiveCare住民 | 營運儀錶板 | ../liveCare/Dashboard.html | 部分完成 | backend/dashboard；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 221a | LiveCare住民 | 個案管理 | ../liveCare/CaseManagement.html | 部分完成 | backend/intake；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 221h | LiveCare住民 | 照護紀錄表(CURD已完成) | ../liveCare/LTCCaseLiveCareService.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2311 | LiveCare住民 | 交班(CURD已完成) | ../liveCare/HandOver.html | 部分完成 | backend/handover；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 2312 | LiveCare住民 | 其他事務交班(CURD已完成) | ../liveCare/HandOverOther.html | 部分完成 | backend/handover；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 2411 | LiveCare住民 | 房間管理 | ../liveCare/BedRoom.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2412 | LiveCare住民 | 床位管理 | ../liveCare/Bed.html | 部分完成 | backend/bed-assignment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 251a | LiveCare住民 | 照服員管理 | ../liveCare/User.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 251d | LiveCare住民 | 角色管理 | ../liveCare/UserGroup.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 252a | LiveCare住民 | 菜單管理 | ../liveCare/FoodManagement.html | 部分完成 | backend/menu；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 252b | LiveCare住民 | 每月菜單 | ../liveCare/MonthMenu.html | 部分完成 | backend/menu；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 253a | LiveCare住民 | 倉儲管理 | ../liveCare/WarehouseManagement.html | 部分完成 | backend/inventory；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 254a | LiveCare住民 | 藥品管理 | ../liveCare/Medicine.html | 部分完成 | backend/medication；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 254b | LiveCare住民 | 藥品用法清單 | ../liveCare/MedicineUsage.html | 部分完成 | backend/medication；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 255a | LiveCare住民 | 交通車管理 | ../liveCare/Traffic.html | 部分完成 | backend/transport；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 256a | LiveCare住民 | 公告管理 | ../liveCare/Bulletin.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 256b | LiveCare住民 | 訊息管理 | ../liveCare/Message.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 261a | LiveCare住民 | 報表類別管理 | ../liveCare/CategoryManagement.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 261b | LiveCare住民 | 全表瀏覽 | ../liveCare/ReportBrowser.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 261c | LiveCare住民 | 評估總表 | ../liveCare/ReportSummary.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 262a | LiveCare住民 | 疾病史(CURD已完成) | ../liveCare/LTCCaseMedicalHistory.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 262b | LiveCare住民 | 藥物安全性評估(CURD已完成) | ../liveCare/LTCCaseDrugSafety.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 262d | LiveCare住民 | 壓力性損傷危險評估(CURD已完成) | ../liveCare/LTCCasePressureInjury.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 262e | LiveCare住民 | 跌倒危險性評估(CURD已完成) | ../liveCare/LTCCaseFallRisk.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 262k | LiveCare住民 | 疼痛評估(CURD已完成) | ../liveCare/LTCCasePainAssessment.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 262l | LiveCare住民 | 衰弱評估(CURD已完成) | ../liveCare/LTCCaseFrailtyAssessment.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263a | LiveCare住民 | 社會功能評估表(CURD已完成) | ../liveCare/LTCCaseSocialfunction.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263b | LiveCare住民 | 尿失禁評估表(CURD已完成) | ../liveCare/LTCCaseIncontinence.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263c | LiveCare住民 | AD8極早期失智篩檢量表(CURD已完成) | ../liveCare/LTCCaseAD8.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 263d | LiveCare住民 | GDS-15老人憂鬱評估表(CURD已完成) | ../liveCare/LTCCaseGDS15.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263e | LiveCare住民 | 入住健康評估表(CURD已完成) | ../liveCare/LTCCaseAdmission.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263f | LiveCare住民 | EAT-10吞嚥困難評估表(CURD已完成) | ../liveCare/LTCCaseEAT10.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263g | LiveCare住民 | 個別化活動需求評估表(CURD已完成) | ../liveCare/LTCCaseIndividualNeeds.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263h | LiveCare住民 | 傷口評估表(CURD已完成) | ../liveCare/LTCCaseWound.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263i | LiveCare住民 | 吞嚥功能評估表(CURD已完成) | ../liveCare/LTCCaseSwallowing.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263j | LiveCare住民 | 約束評估表(CURD已完成) | ../liveCare/LTCCaseRestraint.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263k | LiveCare住民 | 口腔健康評估表(CURD已完成) | ../liveCare/LTCCaseOralAssessment.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263l | LiveCare住民 | 尿管移除評估表(CURD已完成) | ../liveCare/LTCCaseRemoveCatheter.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263m | LiveCare住民 | 情緒問題評估(CURD已完成) | ../liveCare/LTCCaseEmotionalEval.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263o | LiveCare住民 | CMAI 躁動行為評估(CURD已完成) | ../liveCare/LTCCaseCMAI.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263p | LiveCare住民 | 復健評估表(CURD已完成) | ../liveCare/LTCCaseRehabEval.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263q | LiveCare住民 | 體適能檢測表(CURD已完成) | ../liveCare/LTCCasePhysicalFitness.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 263r | LiveCare住民 | 靈性需求評估表(CURD已完成) | ../liveCare/LTCCaseSpiritualNeeds.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263s | LiveCare住民 | 適應狀況評估表(CURD已完成) | ../liveCare/LTCCaseAdaptationAssessment.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 263t | LiveCare住民 | 健康習慣評估表(CURD已完成) | ../liveCare/LTCCaseShortFormHealthHabit.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 264a | LiveCare住民 | 輪椅評估表(CURD已完成) | ../liveCare/LTCCaseWheelchairAssessment.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 264b | LiveCare住民 | 跨團隊會議 | ../liveCare/TeamMeeting.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 282a | LiveCare住民 | 品質提升資料上傳 | ../liveCare/QualityUpload.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 283a | LiveCare住民 | F01 & F02 工作小組成員名冊&角色能力評估表 | ../liveCare/LiveCareISPF01.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 283b | LiveCare住民 | F03 個別化支持計畫跨專業初步整合評估表 | ../liveCare/LiveCareISPF03.html | 部分完成 | backend/assessment；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 283c | LiveCare住民 | F04 個別化支持計畫三方共識會談紀錄 | ../liveCare/LiveCareISPF04.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 283d | LiveCare住民 | F05 跨專業團隊會議紀錄表 | ../liveCare/LiveCareISPF05.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 283e | LiveCare住民 | F06 個別化支持計畫表 | ../liveCare/LiveCareISPF06.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 283f | LiveCare住民 | F07 個別化支持計畫執行紀錄表 | ../liveCare/LiveCareISPF07.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 283g | LiveCare住民 | F08 個別化支持計畫追蹤評值與修正紀錄表 | ../liveCare/LiveCareISPF08.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 283h | LiveCare住民 | F09 個別化支持計畫返家支持與轉銜計畫表 | ../liveCare/LiveCareISPF09.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 283i | LiveCare住民 | F10 個別化支持計畫一致性稽核表 | ../liveCare/LiveCareISPF10.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 283j | LiveCare住民 | F11 個別化支持計畫年度成果分享摘要表 | ../liveCare/LiveCareISPF11.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A11 | LiveCare住民 | 機構基本資料 | ../liveCare/Agency.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A12 | LiveCare住民 | 電子章上傳 | ../liveCare/SignatureUpload.html | 紅線待裁 | Batch 7–8；不得捏造官方碼/金額/外部介接 | Wilson＋控制中樞 |
| 2A13 | LiveCare住民 | 服務項目 | ../liveCare/ServiceItem.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 2A14 | LiveCare住民 | 服務項目照顧目標預設值 | ../liveCare/LTCItemDefault.html | 部分完成 | backend/service-record；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 2A15 | LiveCare住民 | 國例假日設定 | ../liveCare/StateHolidays.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A16 | LiveCare住民 | 集團員工 | ../liveCare/GroupUser.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A17 | LiveCare住民 | 片語管理 | ../liveCare/GroupPhrase.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A17_1 | LiveCare住民 | ISP片語管理 | ../liveCare/LiveCareISPPhrase.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A18 | LiveCare住民 | 更改集團登入密碼 | ../liveCare/GroupChangePassword.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A19 | LiveCare住民 | 集團系統設定 | ../liveCare/GroupItemSet.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A1A | LiveCare住民 | 機構系統設定 | ../liveCare/AgencyItemSet.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A1B | LiveCare住民 | 常見問題 | ../liveCare/Question.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A1C | LiveCare住民 | 個別化照護計畫表預設值 | ../liveCare/BSheetExtendDefault.html | 部分完成 | backend/careplan；需走垂直流程與整合證據 | 控制中樞＋對應 domain |
| 2A1D | LiveCare住民 | AI使用查詢 | ../liveCare/AIUseLog.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A1E | LiveCare住民 | 照顧問題預設值 | ../liveCare/CareIssuesItemDefault.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A1F | LiveCare住民 | 照顧問題聯動 | ../liveCare/CareIssuesItemLink.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |
| 2A1G | LiveCare住民 | 常用資料 | ../liveCare/FrequentlyUsedData.html | 未開始 | 待功能域拆解與 owner 指派 | 控制中樞／待派工 |

## 統計與使用規則

- 原始模組：238（HomeCare 88／DayCare 75／LiveCare 75）。
- 現行前端頁面檔：46；Router Route 宣告：47；後端 domain 目錄：51。
- 每一列後續必須補 UI、API、FHIR、權限、去敏、錯誤、測試與整合證據，才可從部分完成升級為已完成。
- 不可一對一對應時保留原碼；不得因多個舊頁面共用一個新元件而虛增完成數。
- 交接前置：Claude 或其他 AI 必須先讀本檔、`docs/superpowers/specs/2026-11-01-original-parity-and-flow-design.md`、`docs/superpowers/plans/2026-11-01-original-parity-and-flow-plan.md`、`DOC-REGISTRY.md` 與來源 inventory；不得把部分完成標綠。

## 現行對應索引（供每列證據追溯）

| 功能域 | UI 入口／路由 | backend domain | 主要 FHIR | 第一輪缺口 |
|---|---|---|---|---|
| 開案／個案 | `/intake`、`/cases`、`/cases/:id` | `intake`、`fhir` | Patient、EpisodeOfCare、RelatedPerson | 開案資料尚未在下一頁全程自動帶入 |
| 評估 | `/cases/:id/assess`、`/assessment-results` | `assessment` | Questionnaire、QuestionnaireResponse、Observation | 28 項官方題項與臨床門檻仍是 residual |
| 照護計畫 | `/careplan`、`/careplan-view` | `careplan` | CarePlan、Goal、Task、CareTeam | 評估→計畫的 readback 與跨頁狀態尚待流程測試 |
| 排班 | `/cases/:id/schedule`、`/appointment-board` | `appointment` | Schedule、Slot、Appointment | 排班衝突、服務人員帶入與 HAPI readback 尚待垂直驗收 |
| 床邊服務 | `/cases/:id/service-records` | `service-record` | Procedure、Observation | 服務輸入到交班／統計的單次資料流尚待串接 |
| 給藥 | `/cases/:id/medication`、`/cases/:id/medication-administration` | `medication-request`、`medication-administration`、`medication-statement` | MedicationRequest、MedicationAdministration、MedicationStatement | 真 HAPI 全 matrix、電子簽核、掃碼仍未閉合 |
| 交班 | `/handover-board`、個案交班頁 | `handover`、`handover-task` | Communication、Task | 床邊紀錄→交班線索的自動產生尚待驗收 |
| 品質統計 | `/statistics`、`/dashboard` | `service-stats`、`fall-stats`、`wound-stats` | Measure、MeasureReport、Observation | 統計隔離與月份邊界需納入流程 evidence |

## 第一條垂直流程的明確缺口

1. 開案成功後，評估頁目前仍可能要求重新選個案；須以 opaque id 帶入並在失敗時顯示可理解錯誤，不得假成功。
2. 評估結果要能安全帶入照護計畫，且後端 readback 必須確認相同 tenant/patient；沒有 HAPI readback 不標完成。
3. 照護計畫完成後，排班要沿用服務對象與基本資料；衝突、跨租戶與病人越權必須各有 allow/deny 證據。
