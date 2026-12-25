import { relations } from 'drizzle-orm';
import { account, session, user } from './auth';
import { campus, discoveryPreference, place, userLocation } from './discovery';
import { conversation, conversationMember, message } from './messaging';
import { milestone, milestoneTask } from './milestones';
import { notification, notificationPreference } from './notifications';
import { socialLink, userInterest, userProfile, userSkill } from './profiles';
import { project, projectCategory, projectMember } from './projects';
import { task, taskActivity, taskAssignee, taskComment } from './tasks';
import { workspace, workspaceInvitation, workspaceMember } from './workspaces';

export const userRelations = relations(user, ({ one, many }) => ({
  sessions: many(session),
  accounts: many(account),
  profile: one(userProfile, { fields: [user.id], references: [userProfile.userId] }),
  socialLinks: many(socialLink),
  skills: many(userSkill),
  interests: many(userInterest),
  memberships: many(workspaceMember),
  notifications: many(notification),
  notificationPreferences: many(notificationPreference),
  conversationMemberships: many(conversationMember),
  location: one(userLocation, { fields: [user.id], references: [userLocation.userId] }),
  discoveryPreference: one(discoveryPreference, {
    fields: [user.id],
    references: [discoveryPreference.userId],
  }),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}));

export const userProfileRelations = relations(userProfile, ({ one }) => ({
  user: one(user, { fields: [userProfile.userId], references: [user.id] }),
}));

export const socialLinkRelations = relations(socialLink, ({ one }) => ({
  user: one(user, { fields: [socialLink.userId], references: [user.id] }),
}));

export const userSkillRelations = relations(userSkill, ({ one }) => ({
  user: one(user, { fields: [userSkill.userId], references: [user.id] }),
}));

export const userInterestRelations = relations(userInterest, ({ one }) => ({
  user: one(user, { fields: [userInterest.userId], references: [user.id] }),
}));

export const workspaceRelations = relations(workspace, ({ many }) => ({
  members: many(workspaceMember),
  invitations: many(workspaceInvitation),
  projects: many(project),
  categories: many(projectCategory),
}));

export const workspaceMemberRelations = relations(workspaceMember, ({ one }) => ({
  workspace: one(workspace, {
    fields: [workspaceMember.workspaceId],
    references: [workspace.id],
  }),
  user: one(user, { fields: [workspaceMember.userId], references: [user.id] }),
}));

export const workspaceInvitationRelations = relations(workspaceInvitation, ({ one }) => ({
  workspace: one(workspace, {
    fields: [workspaceInvitation.workspaceId],
    references: [workspace.id],
  }),
}));

export const projectCategoryRelations = relations(projectCategory, ({ one, many }) => ({
  workspace: one(workspace, {
    fields: [projectCategory.workspaceId],
    references: [workspace.id],
  }),
  projects: many(project),
}));

export const projectRelations = relations(project, ({ one, many }) => ({
  workspace: one(workspace, { fields: [project.workspaceId], references: [workspace.id] }),
  category: one(projectCategory, {
    fields: [project.categoryId],
    references: [projectCategory.id],
  }),
  members: many(projectMember),
  tasks: many(task),
  milestones: many(milestone),
}));

export const projectMemberRelations = relations(projectMember, ({ one }) => ({
  project: one(project, { fields: [projectMember.projectId], references: [project.id] }),
  user: one(user, { fields: [projectMember.userId], references: [user.id] }),
}));

export const taskRelations = relations(task, ({ one, many }) => ({
  project: one(project, { fields: [task.projectId], references: [project.id] }),
  assignees: many(taskAssignee),
  comments: many(taskComment),
  activity: many(taskActivity),
  milestoneLinks: many(milestoneTask),
}));

export const taskAssigneeRelations = relations(taskAssignee, ({ one }) => ({
  task: one(task, { fields: [taskAssignee.taskId], references: [task.id] }),
  user: one(user, { fields: [taskAssignee.userId], references: [user.id] }),
}));

export const taskCommentRelations = relations(taskComment, ({ one }) => ({
  task: one(task, { fields: [taskComment.taskId], references: [task.id] }),
  author: one(user, { fields: [taskComment.authorId], references: [user.id] }),
}));

export const taskActivityRelations = relations(taskActivity, ({ one }) => ({
  task: one(task, { fields: [taskActivity.taskId], references: [task.id] }),
}));

export const milestoneRelations = relations(milestone, ({ one, many }) => ({
  project: one(project, { fields: [milestone.projectId], references: [project.id] }),
  tasks: many(milestoneTask),
}));

export const milestoneTaskRelations = relations(milestoneTask, ({ one }) => ({
  milestone: one(milestone, { fields: [milestoneTask.milestoneId], references: [milestone.id] }),
  task: one(task, { fields: [milestoneTask.taskId], references: [task.id] }),
}));

export const notificationRelations = relations(notification, ({ one }) => ({
  user: one(user, { fields: [notification.userId], references: [user.id] }),
}));

export const notificationPreferenceRelations = relations(notificationPreference, ({ one }) => ({
  user: one(user, { fields: [notificationPreference.userId], references: [user.id] }),
}));

export const conversationRelations = relations(conversation, ({ many }) => ({
  members: many(conversationMember),
  messages: many(message),
}));

export const conversationMemberRelations = relations(conversationMember, ({ one }) => ({
  conversation: one(conversation, {
    fields: [conversationMember.conversationId],
    references: [conversation.id],
  }),
  user: one(user, { fields: [conversationMember.userId], references: [user.id] }),
}));

export const messageRelations = relations(message, ({ one }) => ({
  conversation: one(conversation, {
    fields: [message.conversationId],
    references: [conversation.id],
  }),
  sender: one(user, { fields: [message.senderId], references: [user.id] }),
}));

export const placeRelations = relations(place, ({ one, many }) => ({
  parent: one(place, { fields: [place.parentId], references: [place.id], relationName: 'parent' }),
  children: many(place, { relationName: 'parent' }),
  campuses: many(campus),
}));

export const campusRelations = relations(campus, ({ one }) => ({
  city: one(place, { fields: [campus.cityId], references: [place.id] }),
}));

export const userLocationRelations = relations(userLocation, ({ one }) => ({
  user: one(user, { fields: [userLocation.userId], references: [user.id] }),
  campus: one(campus, { fields: [userLocation.campusId], references: [campus.id] }),
}));
