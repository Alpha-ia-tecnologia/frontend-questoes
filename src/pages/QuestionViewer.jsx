import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import Layout from '../components/Layout';
import QuestionCard from '../components/QuestionCard';
import SkillGroup from '../components/SkillGroup';
import LoadingSpinner from '../components/LoadingSpinner';
import { agentApi, docApi, questionsApi } from '../api/api';
import { evaluationData } from '../data/evaluationData';
import ComponentGroup from '../components/ComponentGroup';

export default function QuestionViewer() {
    const navigate = useNavigate();

    const [questions, setQuestions] = useState([]);
    const [selectedQuestions, setSelectedQuestions] = useState([]);
    const [isGeneratingImage, setIsGeneratingImage] = useState(false);
    const [isExporting, setIsExporting] = useState(false);
    const [exportFileName, setExportFileName] = useState('');
    const [showExportModal, setShowExportModal] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');

    // Filtro de validação
    const [validationFilter, setValidationFilter] = useState('all'); // 'all', 'validated', 'pending'

    // Estado para regeneração de imagem
    const [showRegenerateModal, setShowRegenerateModal] = useState(false);
    const [regenerateInstructions, setRegenerateInstructions] = useState('');
    const [questionToRegenerate, setQuestionToRegenerate] = useState(null);

    useEffect(() => {
        // Carrega questões do localStorage
        const savedQuestions = JSON.parse(localStorage.getItem('questions') || '[]');

        // Para questões que têm image_url (salvas no banco), usa a URL
        const questionsWithImages = savedQuestions.map(q => {
            if (q.image_url && !q.image_base64) {
                const imageUrl = q.image_url.startsWith('http')
                    ? q.image_url
                    : `${import.meta.env.VITE_API_URL || 'http://localhost:8000'}${q.image_url}`;
                return {
                    ...q,
                    imageFromServer: imageUrl
                };
            }
            return q;
        });

        setQuestions(questionsWithImages);
    }, []);

    // Agrupar questões por componente curricular e skill
    const { groupedByComponent, sortedComponents } = useMemo(() => {
        // Aplica filtro de validação
        let filtered = questions;
        if (validationFilter === 'validated') {
            filtered = questions.filter(q => q.validated);
        } else if (validationFilter === 'pending') {
            filtered = questions.filter(q => !q.validated);
        }

        // Infere componente curricular a partir do skill usando evaluationData
        const inferComponent = (question) => {
            if (question.curriculum_component) return question.curriculum_component;
            const skill = question.skill || '';
            const idSkill = question.id_skill || '';
            // Busca nos dados de avaliação
            // Estrutura: evaluationData[model].components[compKey][gradeKey] = [{ code, description }]
            for (const [modelKey, model] of Object.entries(evaluationData)) {
                for (const [compKey, compGrades] of Object.entries(model.components || {})) {
                    for (const [gradeKey, skillsList] of Object.entries(compGrades)) {
                        if (!Array.isArray(skillsList)) continue;
                        if (skillsList.some(s => s.code === idSkill || s.description === skill)) {
                            return compKey;
                        }
                    }
                }
            }
            return 'OTHER';
        };

        // Agrupa: componente → skill → questões
        const byComponent = {};
        filtered.forEach(question => {
            const comp = inferComponent(question);
            const skill = question.skill || 'Sem categoria';
            if (!byComponent[comp]) byComponent[comp] = {};
            if (!byComponent[comp][skill]) {
                byComponent[comp][skill] = {
                    skillId: question.id_skill,
                    questions: []
                };
            }
            byComponent[comp][skill].questions.push(question);
        });

        // Ordena componentes (LP, MT, OTHER) e skills dentro de cada componente
        const componentOrder = ['LP', 'MT', 'OTHER'];
        const sorted = Object.keys(byComponent).sort((a, b) => {
            return (componentOrder.indexOf(a) === -1 ? 99 : componentOrder.indexOf(a)) -
                (componentOrder.indexOf(b) === -1 ? 99 : componentOrder.indexOf(b));
        });

        return { groupedByComponent: byComponent, sortedComponents: sorted };
    }, [questions, validationFilter]);

    // Flag para empty check
    const hasQuestions = sortedComponents.length > 0;

    // Todas as questões filtradas para contagem
    const allFilteredQuestions = useMemo(() => {
        return sortedComponents.flatMap(comp =>
            Object.values(groupedByComponent[comp]).flatMap(g => g.questions)
        );
    }, [groupedByComponent, sortedComponents]);

    // Contadores
    const counters = useMemo(() => {
        const total = questions.length;
        const validated = questions.filter(q => q.validated).length;
        return { total, validated, pending: total - validated };
    }, [questions]);

    const handleToggleValidation = async (question) => {
        const newValidated = !question.validated;

        try {
            // Tenta atualizar no backend se a questão tiver ID numérico
            if (typeof question.id === 'number') {
                await questionsApi.toggleValidation(question.id, newValidated);
            }
        } catch (err) {
            // Se falhar no backend, continua apenas localmente
            console.log('Backend update failed, updating locally:', err);
        }

        // Atualiza estado local
        const updatedQuestions = questions.map(q =>
            q.id === question.id
                ? { ...q, validated: newValidated }
                : q
        );
        setQuestions(updatedQuestions);

        // Salva no localStorage
        const questionsForStorage = updatedQuestions.map(q => {
            const { image_base64, ...rest } = q;
            return rest;
        });
        try { localStorage.setItem('questions', JSON.stringify(questionsForStorage)); }
        catch (e) { console.warn('localStorage quota exceeded', e); }

        setSuccess(newValidated ? 'Questão validada!' : 'Validação removida');
        setTimeout(() => setSuccess(''), 2000);
    };

    const handleGenerateImage = async (question) => {
        setIsGeneratingImage(true);
        setError('');

        try {
            const response = await agentApi.generateImage(question);

            const updatedQuestionsState = questions.map(q =>
                q.id === question.id
                    ? {
                        ...q,
                        image_base64: response.image_base64,
                        imageFromServer: response.image_url || null
                    }
                    : q
            );
            setQuestions(updatedQuestionsState);

            const questionsForStorage = updatedQuestionsState.map(q => {
                const { image_base64, ...rest } = q;
                if (q.id === question.id && response.image_url) {
                    return { ...rest, image_url: response.image_url };
                }
                return rest;
            });
            try { localStorage.setItem('questions', JSON.stringify(questionsForStorage)); }
            catch (e) { console.warn('localStorage quota exceeded', e); }

            setSuccess('Imagem gerada e salva com sucesso!');
            return response.image_base64;
        } catch (err) {
            setError('Erro ao gerar imagem: ' + err.message);
            return null;
        } finally {
            setIsGeneratingImage(false);
        }
    };

    const openRegenerateModal = (question) => {
        setQuestionToRegenerate(question);
        setRegenerateInstructions('');
        setShowRegenerateModal(true);
    };

    const handleRegenerateImage = async () => {
        if (!questionToRegenerate || !regenerateInstructions.trim()) {
            setError('Por favor, forneça instruções para correção da imagem.');
            return;
        }

        setIsGeneratingImage(true);
        setError('');
        setShowRegenerateModal(false);

        try {
            const response = await agentApi.regenerateImage(questionToRegenerate, regenerateInstructions);

            const updatedQuestionsState = questions.map(q =>
                q.id === questionToRegenerate.id
                    ? { ...q, image_base64: response.image_base64 }
                    : q
            );
            setQuestions(updatedQuestionsState);

            const questionsForStorage = updatedQuestionsState.map(q => {
                const { image_base64, ...rest } = q;
                return rest;
            });
            try { localStorage.setItem('questions', JSON.stringify(questionsForStorage)); }
            catch (e) { console.warn('localStorage quota exceeded', e); }

            setSuccess('Imagem regenerada com sucesso!');
            setQuestionToRegenerate(null);
            setRegenerateInstructions('');
        } catch (err) {
            setError('Erro ao regenerar imagem: ' + err.message);
        } finally {
            setIsGeneratingImage(false);
        }
    };

    const handleUpdateQuestion = (questionId, updatedFields) => {
        const updatedQuestions = questions.map(q =>
            q.id === questionId
                ? { ...q, ...updatedFields }
                : q
        );
        setQuestions(updatedQuestions);

        const questionsForStorage = updatedQuestions.map(q => {
            const { image_base64, ...rest } = q;
            return rest;
        });
        try { localStorage.setItem('questions', JSON.stringify(questionsForStorage)); }
        catch (e) { console.warn('localStorage quota exceeded', e); }
        setSuccess('Questão atualizada com sucesso!');
    };

    const handleSelectQuestion = (questionId) => {
        setSelectedQuestions(prev =>
            prev.includes(questionId)
                ? prev.filter(id => id !== questionId)
                : [...prev, questionId]
        );
    };

    const handleSelectAll = () => {
        if (selectedQuestions.length === questions.length) {
            setSelectedQuestions([]);
        } else {
            setSelectedQuestions(questions.map(q => q.id));
        }
    };

    const handleExport = async () => {
        if (!exportFileName.trim()) {
            setError('Digite um nome para o arquivo');
            return;
        }

        setIsExporting(true);
        setError('');

        try {
            const questionsToExport = selectedQuestions.length > 0
                ? questions.filter(q => selectedQuestions.includes(q.id))
                : questions;

            const formattedQuestions = questionsToExport.map(q => ({
                question_number: q.question_number,
                id_skill: q.id_skill,
                skill: q.skill,
                proficiency_level: q.proficiency_level,
                proficiency_description: q.proficiency_description,
                title: q.title,
                text: q.text,
                source: q.source,
                question_statement: q.question_statement,
                alternatives: q.alternatives,
                correct_answer: q.correct_answer,
                explanation_question: q.explanation_question,
                ...(q.image_base64 && { image_base64: q.image_base64 }),
                ...(!q.image_base64 && (q.image_url || q.imageFromServer) && {
                    image_url: q.image_url || q.imageFromServer
                }),
            }));

            await docApi.generateDocx(formattedQuestions, exportFileName);
            await docApi.downloadDocx(exportFileName);

            setSuccess('Documento exportado com sucesso!');
            setShowExportModal(false);
            setExportFileName('');
        } catch (err) {
            setError('Erro ao exportar: ' + err.message);
        } finally {
            setIsExporting(false);
        }
    };

    const handleClearAll = () => {
        if (confirm('Tem certeza que deseja limpar todas as questões?')) {
            localStorage.removeItem('questions');
            setQuestions([]);
            setSelectedQuestions([]);
        }
    };

    if (isExporting) {
        return <LoadingSpinner text="Gerando documento DOCX..." />;
    }

    return (
        <Layout>
            <div className="page-header">
                <h1 className="page-title">📝 Minhas Questões</h1>
                <p className="page-subtitle">
                    {counters.total} {counters.total === 1 ? 'questão gerada' : 'questões geradas'}
                    {counters.validated > 0 && (
                        <span className="validated-badge"> • ✓ {counters.validated} validadas</span>
                    )}
                </p>
            </div>

            <div className="page-content">
                {error && (
                    <div className="alert alert-error">
                        {error}
                        <button
                            onClick={() => setError('')}
                            style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}
                        >
                            ✕
                        </button>
                    </div>
                )}

                {success && (
                    <div className="alert alert-success">
                        {success}
                        <button
                            onClick={() => setSuccess('')}
                            style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}
                        >
                            ✕
                        </button>
                    </div>
                )}

                {/* Actions Bar */}
                {questions.length > 0 && (
                    <div className="card actions-card" style={{ marginBottom: 'var(--space-lg)' }}>
                        <div className="actions-bar">
                            <div className="actions-left">
                                <button className="btn btn-primary" onClick={() => navigate('/gerar-questoes')}>
                                    ✨ Gerar Mais
                                </button>
                                <button className="btn btn-secondary" onClick={() => setShowExportModal(true)}>
                                    📥 Exportar {selectedQuestions.length > 0 && `(${selectedQuestions.length})`}
                                </button>
                                <button className="btn btn-ghost" onClick={handleSelectAll}>
                                    {selectedQuestions.length === questions.length ? '☐ Desmarcar' : '☑ Selecionar'}
                                </button>
                            </div>

                            {/* Filtros de validação */}
                            <div className="filter-tabs">
                                <button
                                    className={`filter-tab ${validationFilter === 'all' ? 'active' : ''}`}
                                    onClick={() => setValidationFilter('all')}
                                >
                                    Todas ({counters.total})
                                </button>
                                <button
                                    className={`filter-tab ${validationFilter === 'validated' ? 'active' : ''}`}
                                    onClick={() => setValidationFilter('validated')}
                                >
                                    ✓ Validadas ({counters.validated})
                                </button>
                                <button
                                    className={`filter-tab ${validationFilter === 'pending' ? 'active' : ''}`}
                                    onClick={() => setValidationFilter('pending')}
                                >
                                    ○ Pendentes ({counters.pending})
                                </button>
                            </div>

                            <button className="btn btn-danger btn-sm" onClick={handleClearAll}>
                                🗑️ Limpar
                            </button>
                        </div>
                    </div>
                )}

                {/* Questions List - Grouped by Component and Skill */}
                {questions.length === 0 ? (
                    <div className="empty-state">
                        <div className="empty-state-icon">📝</div>
                        <h3 className="empty-state-title">Nenhuma questão gerada ainda</h3>
                        <p>Comece gerando suas primeiras questões com IA.</p>
                        <button
                            className="btn btn-primary btn-lg"
                            style={{ marginTop: 'var(--space-lg)' }}
                            onClick={() => navigate('/gerar-questoes')}
                        >
                            ✨ Gerar Questões
                        </button>
                    </div>
                ) : !hasQuestions ? (
                    <div className="empty-state">
                        <div className="empty-state-icon">🔍</div>
                        <h3 className="empty-state-title">Nenhuma questão encontrada</h3>
                        <p>Tente outro filtro.</p>
                        <button
                            className="btn btn-secondary"
                            onClick={() => setValidationFilter('all')}
                        >
                            Ver Todas
                        </button>
                    </div>
                ) : (
                    <div className="skill-groups-list">
                        {sortedComponents.map(compId => {
                            const skillGroups = groupedByComponent[compId];
                            const sortedSkillNames = Object.keys(skillGroups).sort();
                            const allCompQuestions = sortedSkillNames.flatMap(s => skillGroups[s].questions);
                            return (
                                <ComponentGroup
                                    key={compId}
                                    componentId={compId}
                                    questions={allCompQuestions}
                                    defaultExpanded={sortedComponents.length <= 2}
                                >
                                    {sortedSkillNames.map(skillName => {
                                        const group = skillGroups[skillName];
                                        return (
                                            <SkillGroup
                                                key={skillName}
                                                skillName={skillName}
                                                skillId={group.skillId}
                                                questions={group.questions}
                                                defaultExpanded={sortedSkillNames.length <= 3}
                                            >
                                                <div className="questions-list">
                                                    {group.questions.map((question) => (
                                                        <div key={question.id} style={{ position: 'relative' }}>
                                                            <div
                                                                style={{
                                                                    position: 'absolute',
                                                                    top: 'var(--space-md)',
                                                                    right: 'var(--space-md)',
                                                                    zIndex: 10
                                                                }}
                                                            >
                                                                <input
                                                                    type="checkbox"
                                                                    className="checkbox"
                                                                    checked={selectedQuestions.includes(question.id)}
                                                                    onChange={() => handleSelectQuestion(question.id)}
                                                                    title="Selecionar para exportação"
                                                                />
                                                            </div>
                                                            <QuestionCard
                                                                question={question}
                                                                onGenerateImage={handleGenerateImage}
                                                                onRegenerateImage={openRegenerateModal}
                                                                onUpdateQuestion={handleUpdateQuestion}
                                                                onToggleValidation={handleToggleValidation}
                                                                isGeneratingImage={isGeneratingImage}
                                                            />
                                                        </div>
                                                    ))}
                                                </div>
                                            </SkillGroup>
                                        );
                                    })}
                                </ComponentGroup>
                            );
                        })}
                    </div>
                )}

                {/* Export Modal */}
                {showExportModal && (
                    <div
                        className="loading-overlay"
                        onClick={() => setShowExportModal(false)}
                        style={{ cursor: 'pointer' }}
                    >
                        <div
                            className="card"
                            style={{ maxWidth: '400px', width: '90%' }}
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="card-header">
                                <h3 className="card-title">📥 Exportar para DOCX</h3>
                            </div>

                            <div className="input-group" style={{ marginBottom: 'var(--space-lg)' }}>
                                <label>Nome do arquivo</label>
                                <input
                                    type="text"
                                    className="input"
                                    placeholder="Ex: questoes-5ano-portugues"
                                    value={exportFileName}
                                    onChange={(e) => setExportFileName(e.target.value)}
                                />
                            </div>

                            <p style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)', marginBottom: 'var(--space-lg)' }}>
                                {selectedQuestions.length > 0
                                    ? `${selectedQuestions.length} questões selecionadas serão exportadas.`
                                    : `Todas as ${questions.length} questões serão exportadas.`
                                }
                            </p>

                            <div style={{ display: 'flex', gap: 'var(--space-md)' }}>
                                <button className="btn btn-primary" onClick={handleExport}>
                                    📥 Exportar
                                </button>
                                <button className="btn btn-secondary" onClick={() => setShowExportModal(false)}>
                                    Cancelar
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Regenerate Image Modal */}
                {showRegenerateModal && (
                    <div
                        className="loading-overlay"
                        onClick={() => setShowRegenerateModal(false)}
                        style={{ cursor: 'pointer' }}
                    >
                        <div
                            className="card"
                            style={{ maxWidth: '500px', width: '90%' }}
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="card-header">
                                <h3 className="card-title">🖼️ Regenerar Imagem</h3>
                            </div>

                            <div className="input-group" style={{ marginBottom: 'var(--space-lg)' }}>
                                <label>Instruções para correção</label>
                                <textarea
                                    className="input"
                                    placeholder="Ex: Mostre exatamente 3 maçãs vermelhas em cima de uma mesa, não inclua números..."
                                    value={regenerateInstructions}
                                    onChange={(e) => setRegenerateInstructions(e.target.value)}
                                    rows={4}
                                    style={{ resize: 'vertical' }}
                                />
                            </div>

                            <p style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)', marginBottom: 'var(--space-lg)' }}>
                                Descreva o que precisa ser corrigido ou melhorado na imagem.
                            </p>

                            <div style={{ display: 'flex', gap: 'var(--space-md)' }}>
                                <button className="btn btn-primary" onClick={handleRegenerateImage}>
                                    🔄 Regenerar
                                </button>
                                <button className="btn btn-secondary" onClick={() => setShowRegenerateModal(false)}>
                                    Cancelar
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </Layout>
    );
}
